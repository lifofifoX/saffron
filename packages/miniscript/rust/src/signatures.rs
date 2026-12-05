use std::collections::HashMap;
use std::str::FromStr;

use miniscript::bitcoin::ecdsa;
use miniscript::bitcoin::hashes::Hash;
use miniscript::bitcoin::hex::{DisplayHex, FromHex};
use miniscript::bitcoin::psbt::{Input, Psbt};
use miniscript::bitcoin::secp256k1::{Message, Secp256k1, VerifyOnly};
use miniscript::bitcoin::sighash::{Prevouts, SighashCache};
use miniscript::bitcoin::taproot::{self, TapLeafHash, TapNodeHash};
use miniscript::bitcoin::{PublicKey, TxOut, XOnlyPublicKey};
use miniscript::descriptor::DefiniteDescriptorKey;
use miniscript::Descriptor;
use serde::{Deserialize, Serialize};

use crate::cache::secp;
use crate::error::{Error, Result};
use crate::paths::{leaf_hash, Branch};
use crate::psbt::{
    path_signers, prepare, sighash_problem, updated, PsbtRequest, Sighash, Spend, TAPROOT_SIGHASH,
    WSH_SIGHASH,
};
use crate::trial::satisfiable;

// A signature as the witness carries it: DER plus the sighash byte for wsh, 64 bytes for Taproot.
// Positions are read as any count a caller may send, past what usize holds in WASM, so one out of
// range only fails its own event.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize, Serialize)]
pub struct RawSignature {
    pub input: u64,
    pub key: u64,
    pub signature: String,
}

#[derive(Debug, Deserialize)]
pub struct CollectRequest {
    #[serde(flatten)]
    pub base: PsbtRequest,
    pub psbts: Vec<String>,
    pub signatures: Vec<RawSignature>,
    // Posted apart, each counts only when every signature in it fits and verifies.
    #[serde(default)]
    pub events: Vec<Vec<RawSignature>>,
}

#[derive(Debug, Serialize)]
pub struct Collected {
    pub psbt: String,
    pub signatures: Vec<RawSignature>,
    pub complete: bool, // every input has the signatures to finalize, given the path's secrets
    pub counted: Vec<bool>, // for each event, whether its signatures went in
}

// What a signer signs on each input of the path, all computed in one pass over the transaction.
#[derive(Debug, Serialize)]
pub struct SigningHashes {
    pub txid: String,
    pub hashes: Vec<SigningHash>,
}

#[derive(Debug, Serialize)]
pub struct SigningHash {
    pub input: usize,
    pub hash: String,
    #[serde(flatten)]
    pub scheme: Scheme,
}

// A wsh signature is ECDSA with SIGHASH_ALL; a Taproot one is Schnorr with SIGHASH_DEFAULT, by the
// key tweaked with the tree's root on the key path.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Scheme {
    Ecdsa,
    Schnorr,
    #[serde(rename_all = "camelCase")]
    KeyPath {
        merkle_root: String,
    },
}

// What one input's signatures must commit to, and who may sign it on this path.
struct Signing {
    index: usize,
    definite: Descriptor<DefiniteDescriptorKey>,
    digest: Message,
    target: Target,
    signers: Vec<(usize, PublicKey)>,
}

enum Target {
    Script,
    Leaf(TapLeafHash),
    // The output key signatures verify against, and the tree root a signer tweaks its key with.
    Key(XOnlyPublicKey, Option<TapNodeHash>),
}

#[derive(Clone, Copy)]
enum Signature {
    Ecdsa(ecdsa::Signature),
    Schnorr(taproot::Signature),
}

// A raw signature that fits the path and verifies, with the input it goes into.
#[derive(Clone, Copy)]
struct Checked {
    signing: usize,
    key: PublicKey,
    signature: Signature,
}

// Puts into the path's PSBT, rebuilt from the caller's own request, only signatures that verify
// against this transaction, from the path's signers, for the chosen leaf. From a signed PSBT,
// signatures from other keys or leaves are left behind; one from a path signer that doesn't
// verify refuses the request, as does any raw signature that doesn't fit. An event that doesn't
// fit is only left out, and a signature posted again is checked once.
pub fn collect_signatures(request: &CollectRequest) -> Result<Collected> {
    let spend = updated(&request.base)?;
    let signings = signings_of(&request.base, &spend)?;
    let mut collected = spend.psbt;
    let secp = secp();

    for text in &request.psbts {
        let signed = Psbt::from_str(text)?;

        if signed.unsigned_tx != collected.unsigned_tx {
            return Err(Error::new("This PSBT is for a different transaction"));
        }

        for (at, signing) in signings.iter().enumerate() {
            for (position, key) in &signing.signers {
                let Some(signature) = found(&signed.inputs[signing.index], &signing.target, key)
                else {
                    continue;
                };

                verify(secp, signing, (*position, key), &signature)?;
                insert(
                    &mut collected,
                    &signings,
                    Checked {
                        signing: at,
                        key: *key,
                        signature,
                    },
                );
            }
        }
    }

    for raw in &request.signatures {
        insert(&mut collected, &signings, check_raw(secp, &signings, raw)?);
    }

    let mut results: HashMap<&RawSignature, Option<Checked>> = HashMap::new();
    let mut counted = Vec::with_capacity(request.events.len());

    for event in &request.events {
        let mut fitting = Vec::with_capacity(event.len());

        for raw in event {
            let result = *results
                .entry(raw)
                .or_insert_with(|| check_raw(secp, &signings, raw).ok());
            let Some(checked) = result else { break };

            fitting.push(checked);
        }

        let fits = fitting.len() == event.len();

        if fits {
            for checked in fitting {
                insert(&mut collected, &signings, checked);
            }
        }

        counted.push(fits);
    }

    let signatures = signings
        .iter()
        .flat_map(|signing| {
            let input = &collected.inputs[signing.index];

            signing.signers.iter().filter_map(move |(position, key)| {
                found(input, &signing.target, key).map(|signature| RawSignature {
                    input: signing.index as u64,
                    key: *position as u64,
                    signature: signature.to_vec().to_lower_hex_string(),
                })
            })
        })
        .collect();
    let mut complete = true;

    for signing in &signings {
        let input = &collected.inputs[signing.index];
        let signed: Vec<PublicKey> = signing
            .signers
            .iter()
            .filter(|(_, key)| found(input, &signing.target, key).is_some())
            .map(|(_, key)| *key)
            .collect();

        if !satisfiable(&signing.definite, &request.base.path, &signed)? {
            complete = false;
            break;
        }
    }

    Ok(Collected {
        psbt: collected.to_string(),
        signatures,
        complete,
        counted,
    })
}

fn check_raw(
    secp: &Secp256k1<VerifyOnly>,
    signings: &[Signing],
    raw: &RawSignature,
) -> Result<Checked> {
    let at = signings
        .iter()
        .position(|signing| signing.index as u64 == raw.input)
        .ok_or_else(|| Error::new(format!("This transaction has no input {}", raw.input)))?;
    let signing = &signings[at];
    let (position, key) = signing
        .signers
        .iter()
        .find(|(position, _)| *position as u64 == raw.key)
        .ok_or_else(|| {
            refused(
                signing.index,
                raw.key,
                "is from a key that doesn't sign on this path",
            )
        })?;
    let signature = Vec::<u8>::from_hex(&raw.signature)
        .ok()
        .and_then(|bytes| read(&signing.target, &bytes))
        .ok_or_else(|| refused(signing.index, *position, "can't be read"))?;

    verify(secp, signing, (*position, key), &signature)?;

    Ok(Checked {
        signing: at,
        key: *key,
        signature,
    })
}

fn insert(psbt: &mut Psbt, signings: &[Signing], checked: Checked) {
    let signing = &signings[checked.signing];
    let into = &mut psbt.inputs[signing.index];

    match (&signing.target, checked.signature) {
        (Target::Script, Signature::Ecdsa(signature)) => {
            into.partial_sigs.insert(checked.key, signature);
        }
        (Target::Leaf(hash), Signature::Schnorr(signature)) => {
            into.tap_script_sigs
                .insert((XOnlyPublicKey::from(checked.key.inner), *hash), signature);
        }
        (Target::Key(..), Signature::Schnorr(signature)) => into.tap_key_sig = Some(signature),
        // verify refuses every other pairing
        _ => {}
    }
}

pub fn signing_hashes(request: &PsbtRequest) -> Result<SigningHashes> {
    let spend = prepare(request, false)?;
    let hashes = signings_of(request, &spend)?
        .into_iter()
        .map(|signing| SigningHash {
            input: signing.index,
            hash: signing.digest.as_ref().to_lower_hex_string(),
            scheme: match signing.target {
                Target::Script => Scheme::Ecdsa,
                Target::Leaf(_) => Scheme::Schnorr,
                Target::Key(_, root) => Scheme::KeyPath {
                    merkle_root: root
                        .map(|root| root.to_byte_array().to_lower_hex_string())
                        .unwrap_or_default(),
                },
            },
        })
        .collect();

    Ok(SigningHashes {
        txid: spend.psbt.unsigned_tx.compute_txid().to_string(),
        hashes,
    })
}

fn signings_of(request: &PsbtRequest, spend: &Spend) -> Result<Vec<Signing>> {
    let psbt = &spend.psbt;
    let prevouts: Vec<TxOut> = psbt
        .inputs
        .iter()
        .map(|input| input.witness_utxo.clone())
        .collect::<Option<_>>()
        .ok_or_else(|| Error::new("Every input needs its previous output"))?;
    let positions: Vec<usize> = request
        .path
        .signers
        .iter()
        .flat_map(|group| group.keys.iter().copied())
        .collect();
    let mut cache = SighashCache::new(&psbt.unsigned_tx);

    request
        .inputs
        .iter()
        .zip(&spend.definite)
        .zip(&spend.keys)
        .map(|((input, definite), keys)| {
            let index = input.input_index;
            let (target, digest) = match (&request.path.branch, definite) {
                (Branch::Script, Descriptor::Wsh(wsh)) => (
                    Target::Script,
                    cache
                        .p2wsh_signature_hash(
                            index,
                            &wsh.inner_script(),
                            prevouts[index].value,
                            WSH_SIGHASH,
                        )
                        .map_err(|error| Error::new(error.to_string()))?
                        .to_byte_array(),
                ),
                (Branch::Leaf { leaf, .. }, Descriptor::Tr(_)) => {
                    let hash = leaf_hash(definite, *leaf)?;

                    (
                        Target::Leaf(hash),
                        cache
                            .taproot_script_spend_signature_hash(
                                index,
                                &Prevouts::All(&prevouts),
                                hash,
                                TAPROOT_SIGHASH,
                            )
                            .map_err(|error| Error::new(error.to_string()))?
                            .to_byte_array(),
                    )
                }
                (Branch::Key, Descriptor::Tr(tr)) => {
                    let spend_info = tr.spend_info();

                    (
                        Target::Key(
                            spend_info.output_key().to_x_only_public_key(),
                            spend_info.merkle_root(),
                        ),
                        cache
                            .taproot_key_spend_signature_hash(
                                index,
                                &Prevouts::All(&prevouts),
                                TAPROOT_SIGHASH,
                            )
                            .map_err(|error| Error::new(error.to_string()))?
                            .to_byte_array(),
                    )
                }
                _ => return Err(Error::new("The spend path does not fit this wallet")),
            };

            Ok(Signing {
                index,
                definite: definite.clone(),
                digest: Message::from_digest(digest),
                target,
                signers: positions
                    .iter()
                    .copied()
                    .zip(path_signers(keys, &request.path)?)
                    .collect(),
            })
        })
        .collect()
}

fn found(input: &Input, target: &Target, key: &PublicKey) -> Option<Signature> {
    match target {
        Target::Script => input.partial_sigs.get(key).copied().map(Signature::Ecdsa),
        Target::Leaf(hash) => input
            .tap_script_sigs
            .get(&(XOnlyPublicKey::from(key.inner), *hash))
            .copied()
            .map(Signature::Schnorr),
        Target::Key(..) => input.tap_key_sig.map(Signature::Schnorr),
    }
}

fn read(target: &Target, bytes: &[u8]) -> Option<Signature> {
    match target {
        Target::Script => ecdsa::Signature::from_slice(bytes)
            .ok()
            .map(Signature::Ecdsa),
        Target::Leaf(_) | Target::Key(..) => taproot::Signature::from_slice(bytes)
            .ok()
            .map(Signature::Schnorr),
    }
}

fn verify(
    secp: &Secp256k1<VerifyOnly>,
    signing: &Signing,
    (position, key): (usize, &PublicKey),
    signature: &Signature,
) -> Result<()> {
    let index = signing.index;

    match (&signing.target, signature) {
        (Target::Script, Signature::Ecdsa(signature)) => {
            if let Some(problem) = sighash_problem(Sighash::Ecdsa(signature.sighash_type)) {
                return Err(refused(index, position, &problem));
            }

            secp.verify_ecdsa(&signing.digest, &signature.signature, &key.inner)
                .map_err(|_| refused(index, position, "doesn't verify"))
        }
        (Target::Leaf(_), Signature::Schnorr(signature)) => check_schnorr(
            secp,
            signature,
            &signing.digest,
            &XOnlyPublicKey::from(key.inner),
            index,
            position,
        ),
        (Target::Key(output_key, _), Signature::Schnorr(signature)) => check_schnorr(
            secp,
            signature,
            &signing.digest,
            output_key,
            index,
            position,
        ),
        _ => Err(refused(
            index,
            position,
            "is the wrong kind for this wallet",
        )),
    }
}

fn check_schnorr(
    secp: &Secp256k1<VerifyOnly>,
    signature: &taproot::Signature,
    digest: &Message,
    key: &XOnlyPublicKey,
    index: usize,
    position: usize,
) -> Result<()> {
    if let Some(problem) = sighash_problem(Sighash::Taproot(signature.sighash_type)) {
        return Err(refused(index, position, &problem));
    }

    secp.verify_schnorr(&signature.signature, digest, key)
        .map_err(|_| refused(index, position, "doesn't verify"))
}

impl Signature {
    fn to_vec(self) -> Vec<u8> {
        match self {
            Signature::Ecdsa(signature) => signature.to_vec(),
            Signature::Schnorr(signature) => signature.to_vec(),
        }
    }
}

fn refused(index: usize, position: impl std::fmt::Display, reason: &str) -> Error {
    Error::new(format!(
        "Input {index}'s signature from key @{position} {reason}"
    ))
}
