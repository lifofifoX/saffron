use miniscript::bitcoin::bip32::{ChildNumber, DerivationPath};
use miniscript::bitcoin::{Address as BitcoinAddress, PublicKey};
use miniscript::descriptor::{DefiniteDescriptorKey, DescriptorPublicKey, SinglePub, SinglePubKey};
use miniscript::{Descriptor, MiniscriptKey, ToPublicKey, TranslateErr, Translator};
use serde::{Deserialize, Serialize};

use crate::analyze::Wallet;
use crate::cache::{chain_for, secp};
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
    let chain = chain_for(&request.descriptor, request.network, request.chain)?;
    let network = request.network.bitcoin();

    request
        .indexes
        .iter()
        .map(|index| {
            let descriptor = chain.at(*index)?.descriptor;
            let script = descriptor.script_pubkey();
            let address = BitcoinAddress::from_script(&script, network)
                .map_err(|error| Error::new(error.to_string()))?;

            Ok(DerivedScript {
                index: *index,
                address: address.to_string(),
                script_pub_key: script.to_hex_string(),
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
#[derive(Clone)]
pub struct Address {
    pub descriptor: Descriptor<DefiniteDescriptorKey>,
    pub keys: Vec<PublicKey>,
}

pub fn wallet_chain(wallet: &Wallet, chain: usize) -> Result<Chain> {
    let mut chains = wallet.descriptor.clone().into_single_descriptors()?;

    if chain >= chains.len() {
        return Err(no_chain(chain));
    }

    build_chain(&wallet.keys, chains.swap_remove(chain), chain)
}

fn build_chain(
    wallet_keys: &[DescriptorPublicKey],
    single_descriptor: Descriptor<DescriptorPublicKey>,
    chain: usize,
) -> Result<Chain> {
    let context = secp();
    let steps = wallet_keys
        .iter()
        .map(|key| {
            let single = key
                .clone()
                .into_single_keys()
                .into_iter()
                .nth(chain)
                .ok_or_else(|| no_chain(chain))?;
            let stepped = stepped::to_chain(context, &single)?;

            Ok((single, stepped))
        })
        .collect::<Result<Vec<_>>>()?;
    let descriptor = translated(&single_descriptor, &mut stepped::Stepped { steps: &steps })?;

    Ok(Chain {
        descriptor,
        keys: steps.into_iter().map(|(_, stepped)| stepped).collect(),
    })
}

// Receive and change: every key ends in /<0;1>/*.
pub fn wallet_chains(wallet: &Wallet) -> Result<Vec<Chain>> {
    let mut chains = wallet
        .descriptor
        .clone()
        .into_single_descriptors()?
        .into_iter();
    let receive = chains.next().ok_or_else(|| no_chain(0))?;
    let change = chains.next().ok_or_else(|| no_chain(1))?;

    Ok(vec![
        build_chain(&wallet.keys, receive, 0)?,
        build_chain(&wallet.keys, change, 1)?,
    ])
}

pub fn no_chain(chain: usize) -> Error {
    Error::new(format!(
        "Chain {chain} is neither receive (0) nor change (1)"
    ))
}

impl Chain {
    // Each key derives one step, once, using the shared verification context and one tree pass.
    pub fn at(&self, index: u32) -> Result<Address> {
        let child = ChildNumber::from_normal_idx(index)
            .map_err(|_| Error::new(format!("Address index {index} is out of range")))?;
        let context = secp();
        let mut derived = Vec::with_capacity(self.keys.len());
        let mut public_keys = Vec::with_capacity(self.keys.len());

        for key in &self.keys {
            let (single, public_key) = derive_single(context, key, child, index)?;

            derived.push((key, single));
            public_keys.push(public_key);
        }

        let descriptor = translated(
            &self.descriptor,
            &mut derived::DerivedKeys { keys: &derived },
        )?;

        Ok(Address {
            descriptor,
            keys: public_keys,
        })
    }
}

fn derive_single(
    context: &miniscript::bitcoin::secp256k1::Secp256k1<miniscript::bitcoin::secp256k1::VerifyOnly>,
    key: &DescriptorPublicKey,
    child: ChildNumber,
    index: u32,
) -> Result<(DefiniteDescriptorKey, PublicKey)> {
    if let DescriptorPublicKey::XPub(xpub) = key {
        if xpub.derivation_path.is_empty()
            && xpub.wildcard == miniscript::descriptor::Wildcard::Unhardened
        {
            let derived_xkey = xpub.xkey.ckd_pub(context, child)?;
            let public_key = PublicKey::new(derived_xkey.public_key);
            let (fingerprint, origin_path) = match &xpub.origin {
                Some((fingerprint, path)) => (*fingerprint, path.child(child)),
                None => (xpub.xkey.fingerprint(), DerivationPath::from(vec![child])),
            };
            let single = DescriptorPublicKey::Single(SinglePub {
                origin: Some((fingerprint, origin_path)),
                key: SinglePubKey::FullKey(public_key),
            });
            let definite = DefiniteDescriptorKey::new(single)
                .map_err(|_| Error::new("A key is not definite"))?;

            return Ok((definite, public_key));
        }
    }

    let definite = key.clone().at_derivation_index(index)?;
    let public_key = definite.to_public_key();
    let origin = (
        definite.master_fingerprint(),
        definite.full_derivation_paths().remove(0),
    );
    let single = DescriptorPublicKey::Single(SinglePub {
        origin: Some(origin),
        key: SinglePubKey::FullKey(public_key),
    });
    let plain =
        DefiniteDescriptorKey::new(single).map_err(|_| Error::new("A key is not definite"))?;

    Ok((plain, public_key))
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
    use miniscript::descriptor::{DefiniteDescriptorKey, DescriptorPublicKey};
    use miniscript::{translate_hash_clone, Translator};

    use crate::error::Error;

    pub struct DerivedKeys<'a> {
        pub keys: &'a [(&'a DescriptorPublicKey, DefiniteDescriptorKey)],
    }

    impl Translator<DescriptorPublicKey> for DerivedKeys<'_> {
        type TargetPk = DefiniteDescriptorKey;
        type Error = Error;

        fn pk(&mut self, key: &DescriptorPublicKey) -> Result<DefiniteDescriptorKey, Error> {
            self.keys
                .iter()
                .find(|(stepped, _)| *stepped == key)
                .map(|(_, definite)| definite.clone())
                .ok_or_else(|| Error::new("A key is not in the wallet's key list"))
        }

        translate_hash_clone!(DescriptorPublicKey);
    }
}
