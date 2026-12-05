use std::sync::Arc;

use miniscript::bitcoin::hashes::{hash160, ripemd160, sha256};
use miniscript::bitcoin::taproot::TapLeafHash;
use miniscript::bitcoin::{absolute, relative};
use miniscript::descriptor::{DefiniteDescriptorKey, DescriptorPublicKey, WshInner};
use miniscript::plan::{Assets, CanSign, Plan, TaprootAvailableLeaves, TaprootCanSign};
use miniscript::policy::{Liftable, Semantic};
use miniscript::{hash256, Descriptor, ScriptContext, Terminal, ToPublicKey, TranslateErr};
use serde::{Deserialize, Serialize};

use crate::derive::Address;
use crate::error::{Error, Result};
use crate::keys::{is_unspendable, receive_key};
use crate::timelocks::{is_absolute_time, is_relative_time};

pub const MAXIMUM_PATHS: usize = 32;
pub const MAXIMUM_LEAVES: usize = 32;

// Outpoint and sequence; the scriptSig length is part of the satisfaction weight.
const INPUT_BASE_WEIGHT: u64 = 160;
const REPLACEABLE_SEQUENCE: u32 = 0xffff_fffd;
const MAXIMUM_TERMS: usize = 64;
const MAXIMUM_CONDITIONS: usize = 16;
const MAXIMUM_SELECTIONS: usize = 64;
const TOO_MANY_PATHS: &str = "This policy has too many ways to spend; simplify it";
const TOO_MANY_SIGNER_SETS: &str =
    "This policy has too many sets of signers to price its fees; simplify it";
pub const UNSIGNABLE_WSH_PATH: &str =
    "In wsh(), Saffron can't sign a path whose signature a hash lock beside it could replace. Use tr() instead.";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Branch {
    Key,
    Leaf { leaf: usize, depth: u8 },
    Script,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct SignerGroup {
    pub threshold: usize,
    pub keys: Vec<usize>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum HashKind {
    Sha256,
    Hash256,
    Ripemd160,
    Hash160,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct HashLock {
    pub kind: HashKind,
    pub digest: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpendPath {
    pub branch: Branch,
    pub signers: Vec<SignerGroup>,
    pub older: Option<u32>,
    pub after: Option<u32>,
    pub hashes: Vec<HashLock>,
    pub sequence: u32,
    pub lock_time: u32,
    pub input_weight: u64,
}

#[derive(Clone, Default, PartialEq)]
struct Term {
    signers: Vec<SignerGroup>,
    older: Option<u32>,
    after: Option<u32>,
    hashes: Vec<HashLock>,
}

// A term to plan along one branch, with the key sets whose signers all cost the same there.
#[derive(PartialEq)]
struct Candidate {
    branch: Branch,
    term: Term,
    uniform: Vec<Vec<usize>>,
}

// A term is dropped only when another term on its branch asks for no more: its signers always
// include the other's, and its timelocks and hashes cover the other's. Every set of signers of
// each path left is then planned, within one budget per wallet, and the heaviest is its weight.
pub fn spend_paths(
    descriptor: &Descriptor<DescriptorPublicKey>,
    keys: &[DescriptorPublicKey],
) -> Result<Vec<SpendPath>> {
    let receive = descriptor.clone().into_single_descriptors()?.remove(0);
    let known = keys
        .iter()
        .map(|key| Ok(receive_key(key)?.at_derivation_index(0)?.to_public_key()))
        .collect::<Result<Vec<_>>>()?;
    let first = with_plain_keys(&receive.at_derivation_index(0)?, known)?;

    spend_paths_with_plain(descriptor, keys, &first)
}

pub fn spend_paths_for_first(
    descriptor: &Descriptor<DescriptorPublicKey>,
    keys: &[DescriptorPublicKey],
    first: &Address,
) -> Result<Vec<SpendPath>> {
    let plain = with_plain_keys(&first.descriptor, first.keys.clone())?;

    spend_paths_with_plain(descriptor, keys, &plain)
}

fn spend_paths_with_plain(
    descriptor: &Descriptor<DescriptorPublicKey>,
    keys: &[DescriptorPublicKey],
    first: &Descriptor<DefiniteDescriptorKey>,
) -> Result<Vec<SpendPath>> {
    let candidates = candidates(descriptor, keys)?;
    let kept: Vec<&Candidate> = candidates
        .iter()
        .enumerate()
        .filter(|(position, candidate)| {
            !candidates
                .iter()
                .enumerate()
                .any(|(other_position, other)| {
                    other_position != *position
                        && other.branch == candidate.branch
                        && implies(&candidate.term, &other.term)
                        && (!implies(&other.term, &candidate.term) || other_position < *position)
                })
        })
        .map(|(_, candidate)| candidate)
        .collect();

    if kept.len() > MAXIMUM_PATHS {
        return Err(Error::new(TOO_MANY_PATHS));
    }

    let hash_locked = candidates
        .iter()
        .any(|candidate| !candidate.term.hashes.is_empty());
    let mut budget = MAXIMUM_SELECTIONS;
    let mut paths = Vec::new();

    for candidate in kept {
        let can_sign = can_sign(first, &candidate.branch)?;
        let mut input_weight = 0;

        for selection in
            signer_selections(&candidate.term.signers, &candidate.uniform, &mut budget)?
        {
            // rust-miniscript's wsh planner won't take a signature that whoever learns a secret
            // beside it could swap out, so it can't price such a path, and nothing could sign it.
            let plan =
                plan_with(first, &candidate.term, &selection, &can_sign).map_err(|error| {
                    if hash_locked && candidate.branch == Branch::Script {
                        Error::new(UNSIGNABLE_WSH_PATH)
                    } else {
                        error
                    }
                })?;

            input_weight = input_weight.max(
                INPUT_BASE_WEIGHT
                    + plan.satisfaction_weight() as u64
                    + witness_script_weight(first),
            );
        }

        let term = candidate.term.clone();

        paths.push(SpendPath {
            branch: candidate.branch.clone(),
            sequence: term.older.unwrap_or(REPLACEABLE_SEQUENCE),
            lock_time: term.after.unwrap_or(0),
            input_weight,
            signers: term.signers,
            older: term.older,
            after: term.after,
            hashes: term.hashes,
        });
    }

    Ok(paths)
}

pub fn leaf_hash(
    descriptor: &Descriptor<DefiniteDescriptorKey>,
    leaf: usize,
) -> Result<TapLeafHash> {
    let Descriptor::Tr(tr) = descriptor else {
        return Err(Error::new("Only Taproot descriptors have leaves"));
    };

    tr.leaves()
        .nth(leaf)
        .map(|leaf| leaf.compute_tap_leaf_hash())
        .ok_or_else(|| Error::new(format!("This descriptor has no leaf {leaf}")))
}

fn candidates(
    descriptor: &Descriptor<DescriptorPublicKey>,
    keys: &[DescriptorPublicKey],
) -> Result<Vec<Candidate>> {
    let mut candidates = Vec::new();

    match descriptor {
        Descriptor::Tr(tr) => {
            if !is_unspendable(tr.internal_key()) {
                candidates.push(Candidate {
                    branch: Branch::Key,
                    term: Term {
                        signers: vec![SignerGroup {
                            threshold: 1,
                            keys: vec![index_of(keys, tr.internal_key())?],
                        }],
                        ..Term::default()
                    },
                    uniform: vec![],
                });
            }

            for (leaf, tap_leaf) in tr.leaves().enumerate() {
                let script = tap_leaf.miniscript();
                let depth = tap_leaf.depth();
                let uniform = uniform_groups(script.iter().map(|node| &node.node), keys)?;

                for term in policy_terms(&script.lift()?.normalized(), keys)? {
                    candidates.push(Candidate {
                        branch: Branch::Leaf { leaf, depth },
                        term,
                        uniform: uniform.clone(),
                    });
                }

                if candidates.len() > MAXIMUM_TERMS {
                    return Err(Error::new(TOO_MANY_PATHS));
                }
            }
        }
        Descriptor::Wsh(wsh) => {
            let uniform = match wsh.as_inner() {
                WshInner::SortedMulti(multi) => vec![key_set(keys, multi.pks())?],
                WshInner::Ms(script) => uniform_groups(script.iter().map(|node| &node.node), keys)?,
            };

            for term in policy_terms(&wsh.lift()?.normalized(), keys)? {
                candidates.push(Candidate {
                    branch: Branch::Script,
                    term,
                    uniform: uniform.clone(),
                });
            }
        }
        _ => return Err(Error::new("Only wsh() and tr() descriptors are supported")),
    }

    if candidates.len() > MAXIMUM_TERMS {
        return Err(Error::new(TOO_MANY_PATHS));
    }

    Ok(candidates)
}

// Signers cost the same within multi(), multi_a(), or among a thresh()'s single-key children:
// each signer replaces the same empty push with a signature.
fn uniform_groups<'a, Context: ScriptContext + 'a>(
    nodes: impl Iterator<Item = &'a Terminal<DescriptorPublicKey, Context>>,
    keys: &[DescriptorPublicKey],
) -> Result<Vec<Vec<usize>>> {
    let mut groups = Vec::new();

    for node in nodes {
        let members: Vec<DescriptorPublicKey> = match node {
            Terminal::Multi(threshold) => threshold.data().to_vec(),
            Terminal::MultiA(threshold) => threshold.data().to_vec(),
            Terminal::Thresh(threshold) => threshold
                .iter()
                .filter_map(|child| single_key(&child.node))
                .collect(),
            _ => continue,
        };

        if !members.is_empty() {
            groups.push(key_set(keys, &members)?);
        }
    }

    Ok(groups)
}

fn single_key<Context: ScriptContext>(
    node: &Terminal<DescriptorPublicKey, Context>,
) -> Option<DescriptorPublicKey> {
    match node {
        Terminal::Alt(inner) | Terminal::Swap(inner) | Terminal::Check(inner) => {
            single_key(&inner.node)
        }
        Terminal::PkK(key) | Terminal::PkH(key) => Some(key.clone()),
        _ => None,
    }
}

fn can_sign(first: &Descriptor<DefiniteDescriptorKey>, branch: &Branch) -> Result<CanSign> {
    Ok(CanSign {
        ecdsa: true,
        taproot: TaprootCanSign {
            key_spend: matches!(branch, Branch::Key),
            script_spend: match branch {
                Branch::Leaf { leaf, .. } => {
                    TaprootAvailableLeaves::Single(leaf_hash(first, *leaf)?)
                }
                _ => TaprootAvailableLeaves::None,
            },
            sighash_default: true,
        },
    })
}

// Whether every spend along `stronger` also meets `weaker`. A term's groups never share keys,
// since a script can't repeat one.
fn implies(stronger: &Term, weaker: &Term) -> bool {
    let signers_cover = weaker.signers.iter().all(|group| {
        let guaranteed: usize = stronger
            .signers
            .iter()
            .map(|other| {
                let outside = other
                    .keys
                    .iter()
                    .filter(|key| !group.keys.contains(key))
                    .count();

                other.threshold.saturating_sub(outside)
            })
            .sum();

        guaranteed >= group.threshold
    });

    signers_cover
        && lock_covers(stronger.older, weaker.older, is_relative_time)
        && lock_covers(stronger.after, weaker.after, is_absolute_time)
        && weaker
            .hashes
            .iter()
            .all(|hash| stronger.hashes.contains(hash))
}

// Consensus orders blocks against blocks and time against time, never one against the other.
fn lock_covers(stronger: Option<u32>, weaker: Option<u32>, is_time: fn(u32) -> bool) -> bool {
    match (stronger, weaker) {
        (_, None) => true,
        (None, Some(_)) => false,
        (Some(strong), Some(weak)) => is_time(strong) == is_time(weak) && weak <= strong,
    }
}

// Plans match keys by origin, and a cosigner can claim an origin nested under another key's,
// which would let one key's assets sign for both. So each key plans under an origin of its own,
// as a plain public key, which also spares every plan from deriving every key again.
fn with_plain_keys(
    descriptor: &Descriptor<DefiniteDescriptorKey>,
    known: Vec<miniscript::bitcoin::PublicKey>,
) -> Result<Descriptor<DefiniteDescriptorKey>> {
    descriptor
        .translate_pk(&mut plain::PlainKeys { known })
        .map_err(|error| match error {
            TranslateErr::TranslatorErr(error) => error,
            TranslateErr::OuterError(error) => Error::new(error.to_string()),
        })
}

// Its own module, since translate_hash_clone! expects the standard Result.
mod plain {
    use miniscript::bitcoin::bip32::{ChildNumber, DerivationPath, Fingerprint};
    use miniscript::bitcoin::PublicKey;
    use miniscript::descriptor::{
        DefiniteDescriptorKey, DescriptorPublicKey, SinglePub, SinglePubKey,
    };
    use miniscript::{translate_hash_clone, ToPublicKey, Translator};

    use crate::error::Error;

    pub struct PlainKeys {
        pub known: Vec<PublicKey>,
    }

    pub fn plain_origin(index: usize) -> (Fingerprint, DerivationPath) {
        (
            Fingerprint::from((index as u32 + 1).to_be_bytes()),
            DerivationPath::from(vec![ChildNumber::Normal { index: 0 }]),
        )
    }

    impl Translator<DefiniteDescriptorKey> for PlainKeys {
        type TargetPk = DefiniteDescriptorKey;
        type Error = Error;

        fn pk(&mut self, key: &DefiniteDescriptorKey) -> Result<DefiniteDescriptorKey, Error> {
            let public_key = key.to_public_key();
            let index = self
                .known
                .iter()
                .position(|known| *known == public_key)
                .ok_or_else(|| Error::new("A key is not in the wallet's key list"))?;
            let plain = DescriptorPublicKey::Single(SinglePub {
                origin: Some(plain_origin(index)),
                key: SinglePubKey::FullKey(public_key),
            });

            DefiniteDescriptorKey::new(plain).map_err(|_| Error::new("A key is not definite"))
        }

        translate_hash_clone!(DefiniteDescriptorKey);
    }
}

fn plan_with(
    first: &Descriptor<DefiniteDescriptorKey>,
    term: &Term,
    signers: &[usize],
    can_sign: &CanSign,
) -> Result<Plan> {
    let mut assets = Assets::new();

    for index in signers {
        assets
            .keys
            .insert((plain::plain_origin(*index), can_sign.clone()));
    }

    if let Some(older) = term.older {
        assets = assets.older(
            relative::LockTime::from_consensus(older)
                .map_err(|error| Error::new(error.to_string()))?,
        );
    }

    if let Some(after) = term.after {
        assets = assets.after(absolute::LockTime::from_consensus(after));
    }

    for hash in &term.hashes {
        add_preimage(&mut assets, hash)?;
    }

    // A Taproot leaf is priced whether or not a hash lock beside a signature could replace it:
    // such a path stays listed, and the trial says it can't be finalized. In wsh() it is refused.
    let plan = match first {
        Descriptor::Tr(_) => first.clone().plan_mall(&assets),
        _ => first.clone().plan(&assets),
    };

    plan.map_err(|_| Error::new("Saffron could not plan a spend along one of this policy's paths"))
}

// Every way to pick exactly each group's threshold of signers: the planner given more keys could
// price a cheaper split. A group inside one uniform set needs one pick; other groups can have
// cheaper and dearer signers, so each of their sets is priced, within the budget.
fn signer_selections(
    groups: &[SignerGroup],
    uniform: &[Vec<usize>],
    budget: &mut usize,
) -> Result<Vec<Vec<usize>>> {
    let mut selections = vec![vec![]];

    for group in groups {
        let picks = if uniform
            .iter()
            .any(|set| group.keys.iter().all(|key| set.contains(key)))
        {
            vec![group.keys[..group.threshold].to_vec()]
        } else if binomial(group.keys.len(), group.threshold).saturating_mul(selections.len())
            > *budget
        {
            return Err(Error::new(TOO_MANY_SIGNER_SETS));
        } else {
            choose(&group.keys, group.threshold)
        };

        selections = selections
            .iter()
            .flat_map(|selection| {
                picks
                    .iter()
                    .map(move |pick| selection.iter().chain(pick).copied().collect())
            })
            .collect();
    }

    if selections.len() > *budget {
        return Err(Error::new(TOO_MANY_SIGNER_SETS));
    }

    *budget -= selections.len();

    Ok(selections)
}

fn binomial(count: usize, chosen: usize) -> usize {
    (0..chosen)
        .try_fold(1u128, |total, step| {
            total
                .checked_mul((count - step) as u128)
                .map(|product| product / (step as u128 + 1))
        })
        .and_then(|total| usize::try_from(total).ok())
        .unwrap_or(usize::MAX)
}

fn choose(items: &[usize], count: usize) -> Vec<Vec<usize>> {
    if count == 0 {
        return vec![vec![]];
    }

    let Some((first, rest)) = items.split_first() else {
        return vec![];
    };
    let mut picks: Vec<Vec<usize>> = choose(rest, count - 1)
        .into_iter()
        .map(|pick| [*first].into_iter().chain(pick).collect())
        .collect();

    picks.extend(choose(rest, count));

    picks
}

fn key_set(keys: &[DescriptorPublicKey], members: &[DescriptorPublicKey]) -> Result<Vec<usize>> {
    let mut indexes = members
        .iter()
        .map(|member| index_of(keys, member))
        .collect::<Result<Vec<_>>>()?;

    indexes.sort_unstable();

    Ok(indexes)
}

// rust-miniscript's wsh plans leave the witness script out of their weight.
fn witness_script_weight(descriptor: &Descriptor<DefiniteDescriptorKey>) -> u64 {
    let Descriptor::Wsh(wsh) = descriptor else {
        return 0;
    };
    let length = wsh.inner_script().len();

    length_prefix(length) + length as u64
}

fn length_prefix(length: usize) -> u64 {
    match length {
        0..0xfd => 1,
        0xfd..=0xffff => 3,
        _ => 5,
    }
}

fn policy_terms(
    policy: &Semantic<DescriptorPublicKey>,
    keys: &[DescriptorPublicKey],
) -> Result<Vec<Term>> {
    let terms = match policy {
        Semantic::Unsatisfiable => vec![],
        Semantic::Trivial => vec![Term::default()],
        Semantic::Key(key) => vec![Term {
            signers: vec![SignerGroup {
                threshold: 1,
                keys: vec![index_of(keys, key)?],
            }],
            ..Term::default()
        }],
        Semantic::After(lock) => vec![Term {
            after: Some(lock.to_consensus_u32()),
            ..Term::default()
        }],
        Semantic::Older(lock) => vec![Term {
            older: Some(lock.to_consensus_u32()),
            ..Term::default()
        }],
        Semantic::Sha256(hash) => vec![hash_term(HashKind::Sha256, hash.to_string())],
        Semantic::Hash256(hash) => vec![hash_term(HashKind::Hash256, hash.to_string())],
        Semantic::Ripemd160(hash) => vec![hash_term(HashKind::Ripemd160, hash.to_string())],
        Semantic::Hash160(hash) => vec![hash_term(HashKind::Hash160, hash.to_string())],
        Semantic::Thresh(threshold) => threshold_terms(threshold.k(), threshold.data(), keys)?,
    };

    if terms.len() > MAXIMUM_TERMS {
        return Err(Error::new(TOO_MANY_PATHS));
    }

    Ok(terms)
}

// A threshold over plain keys stays one "k of these keys" group instead of every combination.
fn threshold_terms(
    threshold: usize,
    parts: &[Arc<Semantic<DescriptorPublicKey>>],
    keys: &[DescriptorPublicKey],
) -> Result<Vec<Term>> {
    let mut key_indexes = Vec::new();
    let mut conditions = Vec::new();

    for part in parts {
        match part.as_ref() {
            Semantic::Key(key) => key_indexes.push(index_of(keys, key)?),
            condition => conditions.push(condition),
        }
    }

    if conditions.len() > MAXIMUM_CONDITIONS {
        return Err(Error::new(
            "This policy has too many conditions in one threshold; simplify it",
        ));
    }

    let mut terms = Vec::new();

    let positions: Vec<usize> = (0..conditions.len()).collect();
    let fewest = threshold.saturating_sub(key_indexes.len());
    let chosen_sets =
        (fewest..=threshold.min(conditions.len())).flat_map(|count| choose(&positions, count));

    for chosen in chosen_sets {
        let keys_needed = threshold - chosen.len();

        let signers = if keys_needed == 0 {
            vec![]
        } else {
            vec![SignerGroup {
                threshold: keys_needed,
                keys: key_indexes.clone(),
            }]
        };
        let mut combined = vec![Term {
            signers,
            ..Term::default()
        }];

        for position in chosen {
            combined = product(&combined, &policy_terms(conditions[position], keys)?)?;
        }

        terms.extend(combined);

        if terms.len() > MAXIMUM_TERMS {
            return Err(Error::new(TOO_MANY_PATHS));
        }
    }

    Ok(terms)
}

fn product(left: &[Term], right: &[Term]) -> Result<Vec<Term>> {
    if left.len() * right.len() > MAXIMUM_TERMS {
        return Err(Error::new(TOO_MANY_PATHS));
    }

    Ok(left
        .iter()
        .flat_map(|first| right.iter().map(move |second| merge(first, second)))
        .collect())
}

fn merge(first: &Term, second: &Term) -> Term {
    Term {
        signers: first
            .signers
            .iter()
            .chain(&second.signers)
            .cloned()
            .collect(),
        older: first.older.max(second.older),
        after: first.after.max(second.after),
        hashes: first.hashes.iter().chain(&second.hashes).cloned().collect(),
    }
}

fn hash_term(kind: HashKind, digest: String) -> Term {
    Term {
        hashes: vec![HashLock { kind, digest }],
        ..Term::default()
    }
}

fn add_preimage(assets: &mut Assets, hash: &HashLock) -> Result<()> {
    let invalid = |_| Error::new(format!("Invalid hash {}", hash.digest));

    match hash.kind {
        HashKind::Sha256 => {
            assets
                .sha256_preimages
                .insert(hash.digest.parse::<sha256::Hash>().map_err(invalid)?);
        }
        HashKind::Hash256 => {
            assets
                .hash256_preimages
                .insert(hash.digest.parse::<hash256::Hash>().map_err(invalid)?);
        }
        HashKind::Ripemd160 => {
            assets
                .ripemd160_preimages
                .insert(hash.digest.parse::<ripemd160::Hash>().map_err(invalid)?);
        }
        HashKind::Hash160 => {
            assets
                .hash160_preimages
                .insert(hash.digest.parse::<hash160::Hash>().map_err(invalid)?);
        }
    }

    Ok(())
}

pub fn index_of(keys: &[DescriptorPublicKey], key: &DescriptorPublicKey) -> Result<usize> {
    keys.iter()
        .position(|candidate| candidate == key)
        .ok_or_else(|| Error::new(format!("Key {key} is not in the wallet's key list")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_locks_only_within_one_unit() {
        let day = Some(0x0040_00aa);

        assert!(lock_covers(Some(20), Some(10), is_relative_time));
        assert!(lock_covers(Some(10), None, is_relative_time));
        assert!(!lock_covers(None, Some(10), is_relative_time));
        assert!(!lock_covers(day, Some(10), is_relative_time));
        assert!(!lock_covers(Some(10), day, is_relative_time));
        assert!(!lock_covers(
            Some(1_800_000_000),
            Some(1000),
            is_absolute_time
        ));
        assert!(!lock_covers(
            Some(500_000_000),
            Some(499_999_999),
            is_absolute_time
        ));
        assert!(lock_covers(
            Some(499_999_999),
            Some(499_999_998),
            is_absolute_time
        ));
    }

    fn group(threshold: usize, count: usize) -> SignerGroup {
        SignerGroup {
            threshold,
            keys: (0..count).collect(),
        }
    }

    #[test]
    fn picks_a_uniform_group_once_and_prices_other_groups_within_the_budget() {
        let mut budget = MAXIMUM_SELECTIONS;
        let uniform = vec![(0..10).collect::<Vec<_>>()];

        assert_eq!(
            signer_selections(&[group(5, 10)], &uniform, &mut budget).unwrap(),
            vec![(0..5).collect::<Vec<_>>()]
        );
        assert_eq!(budget, MAXIMUM_SELECTIONS - 1);
        assert_eq!(
            signer_selections(&[group(2, 4)], &[], &mut budget)
                .unwrap()
                .len(),
            6
        );
        assert_eq!(budget, MAXIMUM_SELECTIONS - 7);
        assert_eq!(
            signer_selections(&[group(3, 10)], &[], &mut budget)
                .unwrap_err()
                .0,
            TOO_MANY_SIGNER_SETS
        );
    }

    #[test]
    fn saturates_large_binomials_and_selection_budget_products() {
        assert_eq!(binomial(100, 50), usize::MAX);
        assert_eq!(binomial(200, 100), usize::MAX);

        let mut budget = MAXIMUM_SELECTIONS;

        assert_eq!(
            signer_selections(&[group(1, 2), group(50, 100)], &[], &mut budget)
                .unwrap_err()
                .0,
            TOO_MANY_SIGNER_SETS
        );
    }
}
