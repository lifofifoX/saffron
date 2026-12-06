use std::str::FromStr;

use miniscript::descriptor::DescriptorPublicKey;
use miniscript::policy::Liftable;
use miniscript::{Descriptor, ForEachKey, Terminal};
use serde::Serialize;

use crate::derive::wallet_chain;
use crate::error::{Error, Result};
use crate::keys::{check_distinct, check_key, is_unspendable, key_info, KeyInfo, MAXIMUM_KEYS};
use crate::network::Network;
use crate::paths::{spend_paths_for_first, SpendPath, MAXIMUM_LEAVES};
use crate::timelocks::{check_timelocks, check_written_dates};
use crate::trial::signable_paths_for_first;
use crate::wallet_policy::{wallet_policy, WalletPolicy};

pub const NO_LEAF: &str = "A Taproot wallet needs at least one script leaf";

pub fn too_many_leaves() -> Error {
    Error::new(format!(
        "A Taproot wallet can have at most {MAXIMUM_LEAVES} leaves"
    ))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputType {
    P2tr,
    P2wsh,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub descriptor: String,
    pub checksum: String,
    pub output_type: OutputType,
    pub receive_descriptor: String,
    pub change_descriptor: String,
    pub wallet_policy: WalletPolicy,
    pub keys: Vec<KeyInfo>,
    pub internal_key: Option<usize>,
    pub paths: Vec<SpendPath>,
    pub signable_paths: Vec<usize>,
}

pub struct Wallet {
    pub descriptor: Descriptor<DescriptorPublicKey>,
    pub keys: Vec<DescriptorPublicKey>,
}

pub fn analyze(text: &str, network: Network) -> Result<Analysis> {
    analyze_wallet(parse_wallet(text, network)?)
}

pub fn analyze_descriptor(
    descriptor: Descriptor<DescriptorPublicKey>,
    network: Network,
) -> Result<Analysis> {
    analyze_wallet(validate_wallet(descriptor, network)?)
}

fn analyze_wallet(wallet: Wallet) -> Result<Analysis> {
    let descriptor = wallet.descriptor.to_string();
    let (_, checksum) = descriptor
        .split_once('#')
        .ok_or_else(|| Error::new("The descriptor has no checksum"))?;
    let mut single = wallet
        .descriptor
        .clone()
        .into_single_descriptors()?
        .into_iter();
    let receive = single
        .next()
        .ok_or_else(|| Error::new("The descriptor has no receive path"))?;
    let change = single
        .next()
        .ok_or_else(|| Error::new("The descriptor has no change path"))?;
    let first = wallet_chain(&wallet, 0)?.at(0)?;
    let paths = spend_paths_for_first(&wallet.descriptor, &wallet.keys, &first)?;
    let signable_paths = signable_paths_for_first(&first, &paths)?;
    let (output_type, internal_key) = match &wallet.descriptor {
        Descriptor::Tr(tr) => (
            OutputType::P2tr,
            Some(crate::paths::index_of(&wallet.keys, tr.internal_key())?),
        ),
        _ => (OutputType::P2wsh, None),
    };

    Ok(Analysis {
        checksum: checksum.to_string(),
        output_type,
        receive_descriptor: receive.to_string(),
        change_descriptor: change.to_string(),
        wallet_policy: wallet_policy(&descriptor, &wallet.keys)?,
        keys: wallet.keys.iter().map(key_info).collect::<Result<_>>()?,
        internal_key,
        paths,
        signable_paths,
        descriptor,
    })
}

pub fn parse_wallet(text: &str, network: Network) -> Result<Wallet> {
    check_written_dates(text)?;

    let descriptor = Descriptor::<DescriptorPublicKey>::from_str(text.trim())?;

    validate_wallet(descriptor, network)
}

fn validate_wallet(
    descriptor: Descriptor<DescriptorPublicKey>,
    network: Network,
) -> Result<Wallet> {
    let internal_key = match &descriptor {
        Descriptor::Tr(tr) => {
            if tr.tap_tree().is_none() {
                return Err(Error::new(NO_LEAF));
            }

            if tr.leaves().count() > MAXIMUM_LEAVES {
                return Err(too_many_leaves());
            }

            let internal = tr.internal_key();

            if tr
                .leaves()
                .any(|leaf| leaf.miniscript().for_any_key(|key| key == internal))
            {
                return Err(Error::new("The internal key also appears in a script leaf"));
            }

            // rust-miniscript 12.3.8 crashed finalizing a Taproot pkh() signature. 13 doesn't, but
            // no wallet needs one: in a leaf, pk() spends with the same key and fewer bytes.
            if tr.leaves().any(|leaf| {
                leaf.miniscript()
                    .iter()
                    .any(|node| matches!(node.node, Terminal::PkH(_) | Terminal::RawPkH(_)))
            }) {
                return Err(Error::new("Taproot leaves must use pk(), not pkh()"));
            }

            Some(internal.clone())
        }
        Descriptor::Wsh(_) => None,
        _ => return Err(Error::new("Only wsh() and tr() descriptors are supported")),
    };

    descriptor.sanity_check()?;

    let keys = ordered_keys(&descriptor)?;

    if keys.iter().filter(|key| !is_unspendable(key)).count() > MAXIMUM_KEYS {
        return Err(Error::new(format!(
            "A wallet can have at most {MAXIMUM_KEYS} keys"
        )));
    }

    for key in &keys {
        check_key(key, network, Some(key) == internal_key.as_ref())?;
    }

    check_distinct(&keys)?;
    check_timelocks(&descriptor.lift()?)?;

    Ok(Wallet { descriptor, keys })
}

// BIP388 numbers keys by where they first appear in the descriptor.
fn ordered_keys(descriptor: &Descriptor<DescriptorPublicKey>) -> Result<Vec<DescriptorPublicKey>> {
    let text = descriptor.to_string();
    let mut keys: Vec<DescriptorPublicKey> = Vec::new();

    descriptor.for_each_key(|key| {
        if !keys.contains(key) {
            keys.push(key.clone());
        }

        true
    });

    let mut positioned = keys
        .into_iter()
        .map(|key| {
            text.find(&key.to_string())
                .map(|position| (position, key))
                .ok_or_else(|| Error::new("A key is missing from the descriptor text"))
        })
        .collect::<Result<Vec<_>>>()?;

    positioned.sort_by_key(|(position, _)| *position);

    Ok(positioned.into_iter().map(|(_, key)| key).collect())
}
