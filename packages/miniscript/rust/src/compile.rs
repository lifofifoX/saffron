use std::str::FromStr;
use std::sync::Arc;

use miniscript::descriptor::{DescriptorPublicKey, TapTree};
use miniscript::expression::{self, Parens, TreeIterItem};
use miniscript::policy::{Concrete, Liftable, Semantic};
use miniscript::{Descriptor, Miniscript, ParseError, ParseTreeError, Segwitv0, Tap, Threshold};
use serde::Deserialize;

use crate::analyze::NO_LEAF;
use crate::error::{Error, Result};
use crate::keys::{unspendable_key, RECEIVE_AND_CHANGE};
use crate::layout::taproot_wallet;
use crate::network::Network;
use crate::timelocks::check_written_dates;
use crate::wallet_policy::substitute_keys;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Context {
    Tr,
    Wsh,
}

// The text is a descriptor, a policy or miniscript, told apart by what it parses as.
#[derive(Debug, Deserialize)]
pub struct CompileRequest {
    pub text: String,
    pub keys: Vec<String>,
    pub context: Context,
    pub network: Network,
}

pub fn compile(request: &CompileRequest) -> Result<String> {
    Ok(compile_descriptor(request)?.to_string())
}

pub fn compile_descriptor(request: &CompileRequest) -> Result<Descriptor<DescriptorPublicKey>> {
    let written = request.text.trim();

    check_written_dates(written)?;

    let keys = request
        .keys
        .iter()
        .map(|key| written_key(key))
        .collect::<Result<Vec<_>>>()?;
    let text = substitute_keys(written, &request.keys)?;
    let refusal = |error, read_as| with_its_place(error, &text, &request.keys, read_as);

    if text.starts_with("tr(") || text.starts_with("wsh(") {
        return Descriptor::<DescriptorPublicKey>::from_str(&text)
            .map_err(|error| refusal(error, ReadAs::Miniscript));
    }

    let unspendable = unspendable_key(&keys, request.network)?;
    match Concrete::<DescriptorPublicKey>::from_str(&text) {
        Ok(policy) => from_policy(&policy, unspendable, request.context),
        Err(policy_error) => match from_miniscript(&text, unspendable, request.context) {
            Ok(descriptor) => Ok(descriptor),
            Err(_) if !looks_like_miniscript(written) => Err(refusal(policy_error, ReadAs::Policy)),
            Err(miniscript_error) => Err(refusal(miniscript_error, ReadAs::Miniscript)),
        },
    }
}

// A key goes into the text as it is written, so before it does it must read as one key and
// nothing more: text after a key could close its fragment and open another.
fn written_key(key: &str) -> Result<DescriptorPublicKey> {
    let parsed = DescriptorPublicKey::from_str(&format!("{key}{RECEIVE_AND_CHANGE}"))?;
    let extended_key = key.rsplit_once(']').map_or(key, |(_, tail)| tail);

    if extended_key.contains('/') {
        return Err(Error::new(format!(
            "Key {key} must not have a path after it"
        )));
    }

    Ok(parsed)
}

fn from_policy(
    policy: &Concrete<DescriptorPublicKey>,
    unspendable: DescriptorPublicKey,
    context: Context,
) -> Result<Descriptor<DescriptorPublicKey>> {
    let descriptor = match context {
        Context::Tr => {
            // The compiler moves a lone key to the key path and then fails on the empty tree.
            if let Semantic::Key(_) = policy.lift()?.normalized() {
                return Err(Error::new(NO_LEAF));
            }

            // Only the unspendable key goes here: a real key would get a key path the policy never granted.
            with_pk_for_pkh(&taproot_wallet(policy, unspendable.clone())?)?
        }
        Context::Wsh => Descriptor::new_wsh(policy.compile::<Segwitv0>()?)?,
    };

    check_same_policy(&descriptor, policy, &unspendable)?;

    Ok(descriptor)
}

// The language a text is read in: a descriptor's scripts are miniscript.
#[derive(Clone, Copy, PartialEq)]
enum ReadAs {
    Policy,
    Miniscript,
}

// Says where in the text a refusal about one of its names applies: which name holds a separator
// twice, and which fragment an unknown name is in.
fn with_its_place(error: miniscript::Error, text: &str, keys: &[String], read_as: ReadAs) -> Error {
    let miniscript::Error::Parse(ParseError::Tree(tree_error)) = &error else {
        return error.into();
    };
    let Ok(tree) = expression::Tree::from_str(text) else {
        return error.into();
    };
    let root = tree.root();
    let placed = match tree_error {
        ParseTreeError::UnknownName { name } => Some(unknown_name(root, name, keys, read_as)),
        ParseTreeError::MultipleSeparators { separator, .. } => root
            .pre_order_iter()
            .rev()
            .find(|node| node.name().matches(*separator).count() > 1)
            .map(|node| {
                format!(
                    "separator '{separator}' occurred multiple times in '{}'",
                    node.name()
                )
            }),
        _ => None,
    };

    placed.map_or_else(|| error.into(), Error::new)
}

// A parser reads a text from its end and stops at the first name it doesn't know. Under a
// misspelt fragment that is one of the fragment's arguments: a number, a key, or in a policy a
// part with a weight, which only an or() takes. So the message also names the fragment the name
// is in, and a key by its @.
fn unknown_name(root: TreeIterItem, name: &str, keys: &[String], read_as: ReadAs) -> String {
    let word = keys
        .iter()
        .position(|key| !key.is_empty() && name.starts_with(key.as_str()))
        .map_or_else(|| name.to_string(), |slot| format!("@{slot}"));
    let enclosing = root
        .pre_order_iter()
        .rev()
        .filter(|node| node.parens() != Parens::Curly && !is_taken_as_written(*node, read_as))
        .find(|node| name_read(*node, read_as) == name)
        .filter(|node| node.n_children() == 0 || read_as == ReadAs::Policy && name.contains('@'))
        .and_then(|node| node.parent());
    let place = match enclosing {
        None => return format!("unrecognized name '{word}'"),
        Some(enclosing) if enclosing.parens() == Parens::Curly => "{}".to_string(),
        Some(enclosing) => format!("{}()", without_prefix(enclosing.name(), read_as)),
    };

    format!("unrecognized name '{word}' in {place}")
}

// The words a parser takes as written, without looking them up as names: a fragment's only
// argument, a thresh's count, and a multi's count and keys. The outermost wsh's only argument is
// a script.
fn is_taken_as_written(node: TreeIterItem, read_as: ReadAs) -> bool {
    let Some(parent) = node.parent() else {
        return false;
    };

    if node.n_children() > 0 {
        return false;
    }

    let outermost = parent.parent().is_none();

    match without_prefix(parent.name(), read_as) {
        "wsh" if outermost => false,
        "multi" | "multi_a" => true,
        "thresh" if node.is_first_child() => true,
        _ => parent.n_children() == 1,
    }
}

// The name a parser looks up for a node: a miniscript's without its wrappers (v:), and a policy's
// without its weight (99@) where it is a part of an or().
fn name_read<'text>(node: TreeIterItem<'text>, read_as: ReadAs) -> &'text str {
    let in_an_or = node
        .parent()
        .is_some_and(|parent| without_prefix(parent.name(), read_as) == "or");

    match read_as {
        ReadAs::Policy if !in_an_or => node.name(),
        _ => without_prefix(node.name(), read_as),
    }
}

// A name without what its language writes before it: a miniscript's wrappers, a policy's weight.
fn without_prefix(name: &str, read_as: ReadAs) -> &str {
    let separator = match read_as {
        ReadAs::Policy => '@',
        ReadAs::Miniscript => ':',
    };

    name.split_once(separator).map_or(name, |(_, rest)| rest)
}

fn from_miniscript(
    text: &str,
    unspendable: DescriptorPublicKey,
    context: Context,
) -> std::result::Result<Descriptor<DescriptorPublicKey>, miniscript::Error> {
    Ok(match context {
        Context::Tr => Descriptor::new_tr(
            unspendable,
            Some(TapTree::leaf(
                Miniscript::<DescriptorPublicKey, Tap>::from_str(text)?,
            )),
        )?,
        Context::Wsh => {
            Descriptor::new_wsh(Miniscript::<DescriptorPublicKey, Segwitv0>::from_str(text)?)?
        }
    })
}

// Policies have no wrappers, underscores or these fragments, so a text that fails both parses
// gets the error of the language it was written in.
fn looks_like_miniscript(text: &str) -> bool {
    text.contains([':', '_'])
        || ["andor(", "multi(", "pkh("]
            .iter()
            .any(|fragment| text.contains(fragment))
}

// The Taproot compiler writes pkh() for some ors. In a leaf, pk() spends with the same key and
// fewer bytes, and Saffron refuses a leaf with pkh().
fn with_pk_for_pkh(
    descriptor: &Descriptor<DescriptorPublicKey>,
) -> Result<Descriptor<DescriptorPublicKey>> {
    let text = descriptor.to_string();
    let (body, _) = text
        .split_once('#')
        .ok_or_else(|| Error::new("The descriptor has no checksum"))?;

    if !body.contains("pkh(") && !body.contains("pk_h(") {
        return Ok(descriptor.clone());
    }

    Ok(Descriptor::from_str(
        &body.replace("pkh(", "pk(").replace("pk_h(", "pk_k("),
    )?)
}

fn check_same_policy(
    descriptor: &Descriptor<DescriptorPublicKey>,
    policy: &Concrete<DescriptorPublicKey>,
    unspendable: &DescriptorPublicKey,
) -> Result<()> {
    let compiled = without_key(&descriptor.lift()?, unspendable)?
        .normalized()
        .sorted();
    let intended = policy.lift()?.normalized().sorted();

    if compiled != intended {
        return Err(Error::new(
            "The compiled wallet would not spend exactly as the policy says",
        ));
    }

    Ok(())
}

fn without_key(
    policy: &Semantic<DescriptorPublicKey>,
    removed: &DescriptorPublicKey,
) -> Result<Semantic<DescriptorPublicKey>> {
    Ok(match policy {
        Semantic::Key(key) if key == removed => Semantic::Unsatisfiable,
        Semantic::Thresh(threshold) => {
            let parts = threshold
                .iter()
                .map(|part| without_key(part, removed).map(Arc::new))
                .collect::<Result<Vec<_>>>()?;

            Semantic::Thresh(
                Threshold::new(threshold.k(), parts)
                    .map_err(|error| Error::new(error.to_string()))?,
            )
        }
        other => other.clone(),
    })
}
