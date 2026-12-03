use miniscript::bitcoin::bip32::ChildNumber;
use miniscript::bitcoin::secp256k1::Secp256k1;
use miniscript::bitcoin::PublicKey;
use miniscript::descriptor::{DefiniteDescriptorKey, DescriptorPublicKey};
use miniscript::{Descriptor, MiniscriptKey, ToPublicKey, TranslateErr, Translator};
use serde::{Deserialize, Serialize};

use crate::analyze::{parse_wallet, Wallet};
use crate::error::{Error, Result};
use crate::network::Network;

#[derive(Debug, Deserialize)]
pub struct DeriveRequest {
    pub descriptor: String,
    pub network: Network,
    pub chain: usize,
    pub indexes: Vec<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DerivedScript {
    pub index: u32,
    pub address: String,
    pub script_pub_key: String,
}

pub fn derive(request: &DeriveRequest) -> Result<Vec<DerivedScript>> {
    let wallet = parse_wallet(&request.descriptor, request.network)?;
    let chain = wallet_chain(&wallet, request.chain)?;

    request
        .indexes
        .iter()
        .map(|index| {
            let descriptor = chain.at(*index)?.descriptor;

            Ok(DerivedScript {
                index: *index,
                address: descriptor.address(request.network.bitcoin())?.to_string(),
                script_pub_key: descriptor.script_pubkey().to_hex_string(),
            })
        })
        .collect()
}

// One chain of the wallet, receive or change, with each key stepped to it once, however many
// times the descriptor writes it.
pub struct Chain {
    descriptor: Descriptor<DescriptorPublicKey>,
    keys: Vec<DescriptorPublicKey>,
}

// One address: the descriptor with each key written as its public key under its own origin, so
// scripts, key origins and satisfaction read it without deriving again, and the wallet's keys
// there, in the wallet's order.
pub struct Address {
    pub descriptor: Descriptor<DefiniteDescriptorKey>,
    pub keys: Vec<PublicKey>,
}

pub fn wallet_chain(wallet: &Wallet, chain: usize) -> Result<Chain> {
    let mut chains = wallet.descriptor.clone().into_single_descriptors()?;

    if chain >= chains.len() {
        return Err(no_chain(chain));
    }

    let secp = Secp256k1::verification_only();
    let steps = wallet
        .keys
        .iter()
        .map(|key| {
            let single = key
                .clone()
                .into_single_keys()
                .into_iter()
                .nth(chain)
                .ok_or_else(|| no_chain(chain))?;
            let stepped = stepped::to_chain(&secp, &single)?;

            Ok((single, stepped))
        })
        .collect::<Result<Vec<_>>>()?;
    let descriptor = translated(
        &chains.swap_remove(chain),
        &mut stepped::Stepped { steps: &steps },
    )?;

    Ok(Chain {
        descriptor,
        keys: steps.into_iter().map(|(_, stepped)| stepped).collect(),
    })
}

// Receive and change: every key ends in /<0;1>/*.
pub fn wallet_chains(wallet: &Wallet) -> Result<Vec<Chain>> {
    (0..2).map(|chain| wallet_chain(wallet, chain)).collect()
}

pub fn no_chain(chain: usize) -> Error {
    Error::new(format!(
        "Chain {chain} is neither receive (0) nor change (1)"
    ))
}

impl Chain {
    // Each key derives one step, once.
    pub fn at(&self, index: u32) -> Result<Address> {
        if ChildNumber::from_normal_idx(index).is_err() {
            return Err(Error::new(format!("Address index {index} is out of range")));
        }

        let keys = self
            .keys
            .iter()
            .map(|key| {
                let definite = key.clone().at_derivation_index(index)?;
                let public_key = definite.to_public_key();

                Ok((definite, public_key))
            })
            .collect::<Result<Vec<_>>>()?;
        let descriptor = translated(
            &self.descriptor.at_derivation_index(index)?,
            &mut derived::DerivedKeys { keys: &keys },
        )?;

        Ok(Address {
            descriptor,
            keys: keys.into_iter().map(|(_, key)| key).collect(),
        })
    }
}

fn translated<P, Q, T>(descriptor: &Descriptor<P>, translator: &mut T) -> Result<Descriptor<Q>>
where
    P: MiniscriptKey,
    Q: MiniscriptKey,
    T: Translator<P, TargetPk = Q, Error = Error>,
{
    descriptor
        .translate_pk(translator)
        .map_err(|error| match error {
            TranslateErr::TranslatorErr(error) => error,
            TranslateErr::OuterError(error) => Error::new(error.to_string()),
        })
}

// Its own module, since translate_hash_clone! expects the standard Result.
mod stepped {
    use miniscript::bitcoin::bip32::DerivationPath;
    use miniscript::bitcoin::secp256k1::{Secp256k1, VerifyOnly};
    use miniscript::descriptor::{DescriptorPublicKey, DescriptorXKey};
    use miniscript::{translate_hash_clone, Translator};

    use crate::error::Error;

    // Each key as the wallet's key list stepped it.
    pub struct Stepped<'a> {
        pub steps: &'a [(DescriptorPublicKey, DescriptorPublicKey)],
    }

    // The key's chain step derived into the key itself, with the same origin and full path.
    pub fn to_chain(
        secp: &Secp256k1<VerifyOnly>,
        key: &DescriptorPublicKey,
    ) -> Result<DescriptorPublicKey, Error> {
        let DescriptorPublicKey::XPub(xpub) = key else {
            return Ok(key.clone());
        };
        let (fingerprint, origin_path) = xpub
            .origin
            .clone()
            .unwrap_or_else(|| (xpub.xkey.fingerprint(), DerivationPath::master()));

        Ok(DescriptorPublicKey::XPub(DescriptorXKey {
            origin: Some((fingerprint, origin_path.extend(&xpub.derivation_path))),
            xkey: xpub.xkey.derive_pub(secp, &xpub.derivation_path)?,
            derivation_path: DerivationPath::master(),
            wildcard: xpub.wildcard,
        }))
    }

    impl Translator<DescriptorPublicKey> for Stepped<'_> {
        type TargetPk = DescriptorPublicKey;
        type Error = Error;

        fn pk(&mut self, key: &DescriptorPublicKey) -> Result<DescriptorPublicKey, Error> {
            self.steps
                .iter()
                .find(|(single, _)| single == key)
                .map(|(_, stepped)| stepped.clone())
                .ok_or_else(|| Error::new("A key is not in the wallet's key list"))
        }

        translate_hash_clone!(DescriptorPublicKey);
    }
}

// Its own module, since translate_hash_clone! expects the standard Result.
mod derived {
    use miniscript::bitcoin::PublicKey;
    use miniscript::descriptor::{
        DefiniteDescriptorKey, DescriptorPublicKey, SinglePub, SinglePubKey,
    };
    use miniscript::{translate_hash_clone, Translator};

    use crate::error::Error;

    pub struct DerivedKeys<'a> {
        pub keys: &'a [(DefiniteDescriptorKey, PublicKey)],
    }

    impl Translator<DefiniteDescriptorKey> for DerivedKeys<'_> {
        type TargetPk = DefiniteDescriptorKey;
        type Error = Error;

        fn pk(&mut self, key: &DefiniteDescriptorKey) -> Result<DefiniteDescriptorKey, Error> {
            let (_, public_key) = self
                .keys
                .iter()
                .find(|(definite, _)| definite == key)
                .ok_or_else(|| Error::new("A key is not in the wallet's key list"))?;
            let origin = (
                key.master_fingerprint(),
                key.full_derivation_paths().remove(0),
            );
            let single = DescriptorPublicKey::Single(SinglePub {
                origin: Some(origin),
                key: SinglePubKey::FullKey(*public_key),
            });

            DefiniteDescriptorKey::new(single).map_err(|_| Error::new("A key is not definite"))
        }

        translate_hash_clone!(DefiniteDescriptorKey);
    }
}
