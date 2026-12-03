use std::cmp::{Ordering, Reverse};
use std::collections::BinaryHeap;
use std::sync::Arc;

use miniscript::descriptor::{DescriptorPublicKey, TapTree};
use miniscript::policy::compiler::{self, CompilerError};
use miniscript::policy::Concrete;
use miniscript::{Descriptor, Miniscript, Tap, Terminal};

use crate::analyze::{too_many_leaves, NO_LEAF};
use crate::error::{Error, Result};
use crate::paths::MAXIMUM_LEAVES;

type Policy = Concrete<DescriptorPublicKey>;
type Leaf = Miniscript<DescriptorPublicKey, Tap>;

// Which key takes the key path and where each leaf sits in the tree decide a Taproot wallet's
// addresses, and a portal compiles a wallet from its policy each time it opens. rust-miniscript
// settles ties between equally likely keys and leaves by rules that change between its releases,
// so Saffron lays the wallet out itself, by the rules of 12.3.8, the release its first wallets
// were compiled with. The library checks the policy and compiles each leaf.
pub fn taproot_wallet(
    policy: &Policy,
    unspendable: DescriptorPublicKey,
) -> Result<Descriptor<DescriptorPublicKey>> {
    policy.is_valid().map_err(CompilerError::PolicyError)?;

    match policy.is_safe_nonmalleable() {
        (false, _) => return Err(CompilerError::TopLevelNonSafe.into()),
        (_, false) => return Err(CompilerError::ImpossibleNonMalleableCompilation.into()),
        _ => {}
    }

    let (internal_key, in_leaves) = match key_path_key(&alternatives(policy, 1.0)) {
        Some(key) => (key.clone(), policy.clone().translate_unsatisfiable_pk(key)),
        None => (unspendable, policy.clone()),
    };
    let leaves: Vec<_> = alternatives(&in_leaves, 1.0)
        .into_iter()
        .filter(|(_, alternative)| **alternative != Concrete::Unsatisfiable)
        .collect();

    if leaves.len() > MAXIMUM_LEAVES {
        return Err(too_many_leaves());
    }

    let mut subtrees = BinaryHeap::new();

    for (probability, alternative) in leaves {
        let leaf = compiler::best_compilation::<DescriptorPublicKey, Tap>(alternative)?;

        leaf.sanity_check()
            .map_err(|error| Error::new(error.to_string()))?;
        subtrees.push((
            Reverse(Probability(probability)),
            Subtree::Leaf(Arc::new(leaf)),
        ));
    }

    Ok(Descriptor::new_tr(internal_key, Some(joined(subtrees)?))?)
}

// The policy's top-level alternatives, each with how likely the policy says it is: an or() splits
// by its weights and a thresh(1, ...) evenly. The weight is multiplied in before the division, as
// 12.3.8 did: the other order rounds some probabilities another way, and settles other ties.
fn alternatives(policy: &Policy, probability: f64) -> Vec<(f64, &Policy)> {
    match policy {
        Concrete::Or(parts) => {
            let total: usize = parts.iter().map(|(weight, _)| *weight).sum();

            parts
                .iter()
                .flat_map(|(weight, part)| {
                    alternatives(part, probability * *weight as f64 / total as f64)
                })
                .collect()
        }
        Concrete::Thresh(threshold) if threshold.is_or() => threshold
            .iter()
            .flat_map(|part| alternatives(part, probability / threshold.n() as f64))
            .collect(),
        other => vec![(probability, other)],
    }
}

// The key path goes to the likeliest key that spends alone, and among equally likely ones to the
// first the policy names.
fn key_path_key<'a>(alternatives: &[(f64, &'a Policy)]) -> Option<&'a DescriptorPublicKey> {
    let mut likeliest = None;
    let mut highest = 0.0;

    for (probability, alternative) in alternatives {
        let Concrete::Key(key) = alternative else {
            continue;
        };

        if *probability > highest {
            highest = *probability;
            likeliest = Some(key);
        }
    }

    likeliest
}

// A Huffman tree: the two least likely subtrees are joined until one is left, so the likelier a
// leaf, the shorter its proof. Among equally likely subtrees the greater goes first.
fn joined(
    mut subtrees: BinaryHeap<(Reverse<Probability>, Subtree)>,
) -> Result<TapTree<DescriptorPublicKey>> {
    loop {
        let Some((Reverse(Probability(first_probability)), first)) = subtrees.pop() else {
            return Err(Error::new(NO_LEAF));
        };
        let Some((Reverse(Probability(second_probability)), second)) = subtrees.pop() else {
            return first.into_tap_tree();
        };

        subtrees.push((
            Reverse(Probability(first_probability + second_probability)),
            Subtree::Branch(Box::new(first), Box::new(second)),
        ));
    }
}

struct Probability(f64);

impl Ord for Probability {
    fn cmp(&self, other: &Self) -> Ordering {
        self.0.total_cmp(&other.0)
    }
}

impl PartialOrd for Probability {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Probability {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}

impl Eq for Probability {}

enum Subtree {
    Branch(Box<Subtree>, Box<Subtree>),
    Leaf(Arc<Leaf>),
}

impl Subtree {
    fn into_tap_tree(self) -> Result<TapTree<DescriptorPublicKey>> {
        match self {
            Subtree::Leaf(leaf) => Ok(TapTree::leaf(leaf)),
            Subtree::Branch(left, right) => {
                TapTree::combine(left.into_tap_tree()?, right.into_tap_tree()?)
                    .map_err(|error| Error::new(error.to_string()))
            }
        }
    }
}

// 12.3.8's order of subtrees: a branch before a leaf, branches by their left side and then their
// right, and leaves by their miniscript.
impl Ord for Subtree {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Subtree::Branch(left, right), Subtree::Branch(other_left, other_right)) => {
                left.cmp(other_left).then_with(|| right.cmp(other_right))
            }
            (Subtree::Branch(..), Subtree::Leaf(_)) => Ordering::Less,
            (Subtree::Leaf(_), Subtree::Branch(..)) => Ordering::Greater,
            (Subtree::Leaf(leaf), Subtree::Leaf(other_leaf)) => fragment_order(leaf, other_leaf),
        }
    }
}

impl PartialOrd for Subtree {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Subtree {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}

impl Eq for Subtree {}

// 12.3.8's order of miniscripts: by the kind of fragment, in the order below, and two of a kind by
// what they hold, from left to right. 13 orders them by name.
fn fragment_order(first: &Leaf, second: &Leaf) -> Ordering {
    use Terminal::*;

    match (first.as_inner(), second.as_inner()) {
        (PkK(key), PkK(other)) | (PkH(key), PkH(other)) => key.cmp(other),
        (RawPkH(hash), RawPkH(other)) | (Hash160(hash), Hash160(other)) => hash.cmp(other),
        (After(lock), After(other)) => lock.cmp(other),
        (Older(lock), Older(other)) => lock.cmp(other),
        (Sha256(hash), Sha256(other)) => hash.cmp(other),
        (Hash256(hash), Hash256(other)) => hash.cmp(other),
        (Ripemd160(hash), Ripemd160(other)) => hash.cmp(other),
        (Alt(inner), Alt(other))
        | (Swap(inner), Swap(other))
        | (Check(inner), Check(other))
        | (DupIf(inner), DupIf(other))
        | (Verify(inner), Verify(other))
        | (NonZero(inner), NonZero(other))
        | (ZeroNotEqual(inner), ZeroNotEqual(other)) => fragment_order(inner, other),
        (AndV(left, right), AndV(other_left, other_right))
        | (AndB(left, right), AndB(other_left, other_right))
        | (OrB(left, right), OrB(other_left, other_right))
        | (OrD(left, right), OrD(other_left, other_right))
        | (OrC(left, right), OrC(other_left, other_right))
        | (OrI(left, right), OrI(other_left, other_right)) => {
            fragment_order(left, other_left).then_with(|| fragment_order(right, other_right))
        }
        (AndOr(test, then, otherwise), AndOr(other_test, other_then, other_otherwise)) => {
            fragment_order(test, other_test)
                .then_with(|| fragment_order(then, other_then))
                .then_with(|| fragment_order(otherwise, other_otherwise))
        }
        (Thresh(threshold), Thresh(other)) => threshold.k().cmp(&other.k()).then_with(|| {
            threshold
                .iter()
                .zip(other.iter())
                .map(|(part, other_part)| fragment_order(part, other_part))
                .find(|order| order.is_ne())
                .unwrap_or_else(|| threshold.n().cmp(&other.n()))
        }),
        (Multi(threshold), Multi(other)) => threshold.cmp(other),
        (MultiA(threshold), MultiA(other)) => threshold.cmp(other),
        (fragment, other) => fragment_rank(fragment).cmp(&fragment_rank(other)),
    }
}

fn fragment_rank(fragment: &Terminal<DescriptorPublicKey, Tap>) -> u8 {
    match fragment {
        Terminal::True => 0,
        Terminal::False => 1,
        Terminal::PkK(_) => 2,
        Terminal::PkH(_) => 3,
        Terminal::RawPkH(_) => 4,
        Terminal::After(_) => 5,
        Terminal::Older(_) => 6,
        Terminal::Sha256(_) => 7,
        Terminal::Hash256(_) => 8,
        Terminal::Ripemd160(_) => 9,
        Terminal::Hash160(_) => 10,
        Terminal::Alt(_) => 11,
        Terminal::Swap(_) => 12,
        Terminal::Check(_) => 13,
        Terminal::DupIf(_) => 14,
        Terminal::Verify(_) => 15,
        Terminal::NonZero(_) => 16,
        Terminal::ZeroNotEqual(_) => 17,
        Terminal::AndV(..) => 18,
        Terminal::AndB(..) => 19,
        Terminal::AndOr(..) => 20,
        Terminal::OrB(..) => 21,
        Terminal::OrD(..) => 22,
        Terminal::OrC(..) => 23,
        Terminal::OrI(..) => 24,
        Terminal::Thresh(_) => 25,
        Terminal::Multi(_) => 26,
        Terminal::MultiA(_) => 27,
    }
}
