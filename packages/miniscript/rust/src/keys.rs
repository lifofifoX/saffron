use std::str::FromStr;

use miniscript::bitcoin::bip32::{ChainCode, ChildNumber, DerivationPath, Fingerprint, Xpub};
use miniscript::bitcoin::hashes::{sha256, Hash, HashEngine};
use miniscript::bitcoin::secp256k1::PublicKey;
use miniscript::descriptor::{DescriptorMultiXKey, DescriptorPublicKey, Wildcard};
use serde::Serialize;

use crate::error::{Error, Result};
use crate::network::Network;

pub const MAXIMUM_KEYS: usize = 20;

// Every key ends in its receive and change steps, then a wildcard.
pub const RECEIVE_AND_CHANGE: &str = "/<0;1>/*";

// BIP341's H point, whose discrete logarithm nobody knows.
const UNSPENDABLE_POINT: [u8; 33] = [
    0x02, 0x50, 0x92, 0x9b, 0x74, 0xc1, 0xa0, 0x49, 0x54, 0xb7, 0x8b, 0x4b, 0x60, 0x35, 0xe9, 0x7a,
    0x5e, 0x07, 0x8a, 0x5a, 0x0f, 0x28, 0xec, 0x96, 0xd5, 0x47, 0xbf, 0xee, 0x9a, 0xce, 0x80, 0x3a,
    0xc0,
];

const STANDARD_PURPOSES: [u32; 6] = [44, 48, 49, 84, 86, 87];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInfo {
    pub expression: String,
    pub extended_key: String,
    pub fingerprint: Option<String>,
    pub origin_path: Option<String>,
    pub unspendable: bool,
}

pub fn is_unspendable(key: &DescriptorPublicKey) -> bool {
    match key {
        DescriptorPublicKey::MultiXPub(multi) => {
            multi.xkey.public_key.serialize() == UNSPENDABLE_POINT
        }
        _ => false,
    }
}

// Each wallet gets its own unspendable key: H with a chain code that commits to the other keys.
pub fn unspendable_key(
    keys: &[DescriptorPublicKey],
    network: Network,
) -> Result<DescriptorPublicKey> {
    let mut engine = sha256::Hash::engine();

    for key in keys {
        engine.input(&multi_key(key)?.xkey.public_key.serialize());
    }

    let xkey = Xpub {
        network: network.kind(),
        depth: 0,
        parent_fingerprint: Fingerprint::default(),
        child_number: ChildNumber::Normal { index: 0 },
        public_key: PublicKey::from_slice(&UNSPENDABLE_POINT)?,
        chain_code: ChainCode::from(sha256::Hash::from_engine(engine).to_byte_array()),
    };

    DescriptorPublicKey::from_str(&format!("{xkey}{RECEIVE_AND_CHANGE}")).map_err(Error::from)
}

pub fn check_key(key: &DescriptorPublicKey, network: Network, internal: bool) -> Result<()> {
    let multi = multi_key(key)?;

    let paths = multi.derivation_paths.paths();
    let is_receive_and_change = multi.wildcard == Wildcard::Unhardened
        && paths.len() == 2
        && paths[0].as_ref() == [ChildNumber::Normal { index: 0 }]
        && paths[1].as_ref() == [ChildNumber::Normal { index: 1 }];

    if !is_receive_and_change {
        return Err(Error::new(format!(
            "Key {} must end in {RECEIVE_AND_CHANGE}",
            multi.xkey
        )));
    }

    if multi.xkey.network != network.kind() {
        return Err(Error::new(format!(
            "Key {} is for another network",
            multi.xkey
        )));
    }

    // A master key has no parent, and bip32 readers refuse one that names a parent or a child
    // number, so the wallet's own code couldn't derive from a key the engine took.
    if multi.xkey.depth == 0
        && (multi.xkey.parent_fingerprint != Fingerprint::default()
            || multi.xkey.child_number != ChildNumber::Normal { index: 0 })
    {
        return Err(Error::new(format!(
            "Key {} is a master key that names a parent or a child number, which no key derives from",
            multi.xkey
        )));
    }

    if is_unspendable(key) {
        if internal {
            return Ok(());
        }

        return Err(Error::new(
            "The unspendable key can only be Taproot's internal key",
        ));
    }

    let Some((_, origin_path)) = &multi.origin else {
        return Err(Error::new(format!(
            "Key {} has no origin; write it as [fingerprint/path]{}",
            multi.xkey, multi.xkey
        )));
    };

    // The wallet policy writes an origin as [fingerprint/path], which needs a step in the path.
    if origin_path.is_empty() {
        return Err(Error::new(format!(
            "Key {}'s origin has no path; write it as [fingerprint/path]{}",
            multi.xkey, multi.xkey
        )));
    }

    check_coin_type(origin_path, network)
}

pub fn check_distinct(keys: &[DescriptorPublicKey]) -> Result<()> {
    for (position, key) in keys.iter().enumerate() {
        let multi = multi_key(key)?;

        for other in &keys[position + 1..] {
            let other = multi_key(other)?;

            // Whoever holds a key also holds its negation, so only the x coordinate decides who
            // signs; parity, depth, parent and chain code don't.
            if multi.xkey.public_key.x_only_public_key().0
                == other.xkey.public_key.x_only_public_key().0
            {
                return Err(Error::new(format!("Key {} appears twice", multi.xkey)));
            }

            if multi.origin.is_some() && multi.origin == other.origin {
                return Err(Error::new("Two different keys claim the same origin"));
            }
        }
    }

    Ok(())
}

pub fn key_info(key: &DescriptorPublicKey) -> Result<KeyInfo> {
    let multi = multi_key(key)?;
    let extended_key = multi.xkey.to_string();
    let origin = multi
        .origin
        .as_ref()
        .map(|(fingerprint, path)| (fingerprint.to_string(), path_text(path)));
    let expression = match &origin {
        Some((fingerprint, path)) => format!("[{fingerprint}/{path}]{extended_key}"),
        None => extended_key.clone(),
    };

    Ok(KeyInfo {
        expression,
        extended_key,
        fingerprint: origin.as_ref().map(|(fingerprint, _)| fingerprint.clone()),
        origin_path: origin.map(|(_, path)| path),
        unspendable: is_unspendable(key),
    })
}

pub fn receive_key(key: &DescriptorPublicKey) -> Result<DescriptorPublicKey> {
    key.clone()
        .into_single_keys()
        .into_iter()
        .next()
        .ok_or_else(|| Error::new("A key has no receive path"))
}

fn multi_key(key: &DescriptorPublicKey) -> Result<&DescriptorMultiXKey<Xpub>> {
    match key {
        DescriptorPublicKey::MultiXPub(multi) => Ok(multi),
        _ => Err(Error::new(format!(
            "Key {key} must be an extended public key ending in {RECEIVE_AND_CHANGE}"
        ))),
    }
}

fn check_coin_type(origin_path: &DerivationPath, network: Network) -> Result<()> {
    let steps: Vec<ChildNumber> = origin_path.into_iter().copied().collect();

    let [ChildNumber::Hardened { index: purpose }, ChildNumber::Hardened { index: coin_type }, ..] =
        steps.as_slice()
    else {
        return Ok(());
    };

    if !STANDARD_PURPOSES.contains(purpose) || *coin_type == network.coin_type() {
        return Ok(());
    }

    Err(Error::new(format!(
        "Key path {} is for another network",
        path_text(origin_path)
    )))
}

fn path_text(path: &DerivationPath) -> String {
    path.to_string().trim_start_matches("m/").to_string()
}
