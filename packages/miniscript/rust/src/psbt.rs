use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;

use miniscript::bitcoin::consensus::encode::serialize_hex;
use miniscript::bitcoin::psbt::{Input, Psbt};
use miniscript::bitcoin::sighash::{EcdsaSighashType, TapSighashType};
use miniscript::bitcoin::taproot::LeafVersion;
use miniscript::bitcoin::transaction::Version;
use miniscript::bitcoin::{PublicKey, ScriptBuf, XOnlyPublicKey};
use miniscript::descriptor::DefiniteDescriptorKey;
use miniscript::psbt::PsbtExt;
use miniscript::{Descriptor, ForEachKey, ToPublicKey};
use serde::{Deserialize, Serialize};

use crate::cache::{chain_for, secp, spend_paths_for};
use crate::derive::{no_chain, Address, Chain};
use crate::error::{Error, Result};
use crate::network::Network;
use crate::paths::{leaf_hash, Branch, SpendPath};
use crate::secrets::{path_secrets, put_secrets};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PsbtInput {
    pub input_index: usize,
    pub chain: usize,
    pub index: u32,
}

// An output paying this wallet's change, by its index on the change chain.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeOutput {
    pub output_index: usize,
    pub index: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PsbtRequest {
    pub psbt: String,
    pub descriptor: String,
    pub network: Network,
    pub path: SpendPath,
    pub inputs: Vec<PsbtInput>,
    #[serde(default)]
    pub change: Option<ChangeOutput>,
}

// The path's secrets enter the engine here, right before broadcasting reveals them, and in
// checkSecrets, which only checks them against the path.
#[derive(Debug, Deserialize)]
pub struct FinalizeRequest {
    #[serde(flatten)]
    pub base: PsbtRequest,
    pub preimages: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Finalized {
    pub transaction_hex: String,
    pub txid: String,
    pub virtual_size: usize,
}

pub(crate) struct Spend {
    pub psbt: Psbt,
    pub definite: Vec<Descriptor<DefiniteDescriptorKey>>,
    pub keys: Vec<Vec<PublicKey>>, // each input's keys, by their position in the wallet
    pub change: Option<Arc<Chain>>,
}

// Fills each input with exactly what the chosen path needs, and nothing else.
pub fn update_psbt(request: &PsbtRequest) -> Result<String> {
    Ok(updated(request)?.psbt.to_string())
}

pub(crate) fn updated(request: &PsbtRequest) -> Result<Spend> {
    let mut spend = prepare(request, request.change.is_some())?;

    for (input, definite) in request.inputs.iter().zip(&spend.definite) {
        let psbt_input = &mut spend.psbt.inputs[input.input_index];
        let witness_utxo = psbt_input.witness_utxo.take();
        let non_witness_utxo = psbt_input.non_witness_utxo.take();

        *psbt_input = Input {
            witness_utxo,
            non_witness_utxo,
            ..Input::default()
        };

        match (definite, &request.path.branch) {
            (Descriptor::Wsh(wsh), Branch::Script) => {
                psbt_input.witness_script = Some(wsh.inner_script());

                definite.for_each_key(|key| {
                    let origin = (
                        key.master_fingerprint(),
                        key.full_derivation_paths().remove(0),
                    );

                    psbt_input
                        .bip32_derivation
                        .insert(key.to_public_key().inner, origin);

                    true
                });
            }
            (Descriptor::Tr(tr), Branch::Key) => {
                let spend_info = tr.spend_info();
                let key = tr.internal_key();

                psbt_input.tap_internal_key = Some(spend_info.internal_key());
                psbt_input.tap_merkle_root = spend_info.merkle_root();
                psbt_input.tap_key_origins.insert(
                    key.to_x_only_pubkey(),
                    (
                        vec![],
                        (
                            key.master_fingerprint(),
                            key.full_derivation_paths().remove(0),
                        ),
                    ),
                );
            }
            (Descriptor::Tr(tr), Branch::Leaf { leaf, .. }) => {
                let spend_info = tr.spend_info();
                let tap_leaf = spend_info
                    .leaves()
                    .nth(*leaf)
                    .ok_or_else(|| Error::new(format!("This wallet has no leaf {leaf}")))?;
                let hash = tap_leaf.leaf_hash();

                psbt_input.tap_internal_key = Some(spend_info.internal_key());
                psbt_input.tap_merkle_root = spend_info.merkle_root();
                psbt_input.tap_scripts.insert(
                    tap_leaf.control_block().clone(),
                    (tap_leaf.script().to_owned(), tap_leaf.leaf_version()),
                );

                tap_leaf.miniscript().for_each_key(|key| {
                    psbt_input.tap_key_origins.insert(
                        key.to_x_only_pubkey(),
                        (
                            vec![hash],
                            (
                                key.master_fingerprint(),
                                key.full_derivation_paths().remove(0),
                            ),
                        ),
                    );

                    true
                });
            }
            _ => return Err(Error::new("The spend path does not fit this wallet")),
        }
    }

    if let Some(change) = &request.change {
        update_change(&mut spend, change)?;
    }

    Ok(spend)
}

// The change output's key origins let a hardware signer check that the change is the wallet's own.
fn update_change(spend: &mut Spend, change: &ChangeOutput) -> Result<()> {
    let change_chain = spend.change.as_ref().ok_or_else(|| no_chain(1))?;
    let definite = change_chain.at(change.index)?.descriptor;
    let output = spend
        .psbt
        .unsigned_tx
        .output
        .get(change.output_index)
        .ok_or_else(|| Error::new(format!("There is no output {}", change.output_index)))?;

    if output.script_pubkey != definite.script_pubkey() {
        return Err(Error::new(format!(
            "Output {} is not at this wallet's change address {}",
            change.output_index, change.index
        )));
    }

    spend
        .psbt
        .update_output_with_descriptor(change.output_index, &definite)
        .map_err(|error| Error::new(error.to_string()))
}

// Keeps only signatures from the path's signers and exactly the path's secrets, then lets the
// interpreter check the result. Witnesses and preimages already in the PSBT are dropped, since a
// preimage can steer the satisfier onto a heavier branch than the path priced.
pub fn finalize(request: &FinalizeRequest) -> Result<Finalized> {
    let FinalizeRequest {
        base: request,
        preimages,
    } = request;
    let secrets = path_secrets(&request.path, preimages)?;
    let mut spend = prepare(request, false)?;

    for (position, (input, definite)) in request.inputs.iter().zip(&spend.definite).enumerate() {
        let signers = path_signers(&spend.keys[position], &request.path)?;
        let psbt_input = &mut spend.psbt.inputs[input.input_index];

        psbt_input.final_script_sig = None;
        psbt_input.final_script_witness = None;
        put_secrets(psbt_input, &secrets);

        match &request.path.branch {
            Branch::Key => {
                psbt_input.tap_script_sigs.clear();

                let signature = psbt_input.tap_key_sig.ok_or_else(|| {
                    Error::new(format!("Input {} is not signed", input.input_index))
                })?;

                check_sighash(Sighash::Taproot(signature.sighash_type))?;
            }
            Branch::Leaf { leaf, .. } => {
                let hash = leaf_hash(definite, *leaf)?;
                let x_only: Vec<XOnlyPublicKey> =
                    signers.iter().map(|key| key.inner.into()).collect();

                psbt_input.tap_key_sig = None;
                psbt_input.tap_scripts.retain(|_, (script, _)| {
                    miniscript::bitcoin::taproot::TapLeafHash::from_script(
                        script,
                        LeafVersion::TapScript,
                    ) == hash
                });
                psbt_input
                    .tap_script_sigs
                    .retain(|(key, signed_leaf), _| *signed_leaf == hash && x_only.contains(key));

                for signature in psbt_input.tap_script_sigs.values() {
                    check_sighash(Sighash::Taproot(signature.sighash_type))?;
                }
            }
            Branch::Script => {
                psbt_input
                    .partial_sigs
                    .retain(|key, _| signers.contains(key));

                for signature in psbt_input.partial_sigs.values() {
                    check_sighash(Sighash::Ecdsa(signature.sighash_type))?;
                }
            }
        }
    }

    let context = secp();

    spend.psbt.finalize_mut(context).map_err(|errors| {
        Error::new(
            errors
                .first()
                .map_or_else(|| "Could not finalize".to_string(), ToString::to_string),
        )
    })?;

    let transaction = spend.psbt.extract(context)?;

    Ok(Finalized {
        transaction_hex: serialize_hex(&transaction),
        txid: transaction.compute_txid().to_string(),
        virtual_size: transaction.vsize(),
    })
}

pub(crate) fn prepare(request: &PsbtRequest, needs_change: bool) -> Result<Spend> {
    if !spend_paths_for(&request.descriptor, request.network)?.contains(&request.path) {
        return Err(Error::new(
            "The spend path is not one of this wallet's paths",
        ));
    }

    let psbt = Psbt::from_str(&request.psbt)?;

    check_transaction(&psbt, &request.path, &request.inputs)?;

    let mut chains: [Option<Arc<Chain>>; 2] = [None, None];
    let mut derived: HashMap<(usize, u32), (Address, ScriptBuf)> = HashMap::new();
    let mut definite = Vec::with_capacity(request.inputs.len());
    let mut keys = Vec::with_capacity(request.inputs.len());

    for input in &request.inputs {
        if input.chain >= 2 {
            return Err(no_chain(input.chain));
        }

        let chain = match &chains[input.chain] {
            Some(existing) => Arc::clone(existing),
            None => {
                let loaded = chain_for(&request.descriptor, request.network, input.chain)?;
                chains[input.chain] = Some(Arc::clone(&loaded));
                loaded
            }
        };
        let (address, script_pubkey) = match derived.entry((input.chain, input.index)) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(slot) => {
                let address = chain.at(input.index)?;
                let script = address.descriptor.script_pubkey();
                slot.insert((address, script))
            }
        };
        let previous_output = psbt.inputs[input.input_index]
            .witness_utxo
            .as_ref()
            .ok_or_else(|| {
                Error::new(format!(
                    "Input {} has no previous output",
                    input.input_index
                ))
            })?;

        if previous_output.script_pubkey != *script_pubkey {
            return Err(Error::new(format!(
                "Input {} is not at this wallet's address {}/{}",
                input.input_index, input.chain, input.index
            )));
        }

        definite.push(address.descriptor.clone());
        keys.push(address.keys.clone());
    }

    let change = if needs_change {
        match chains[1].take() {
            Some(existing) => Some(existing),
            None => Some(chain_for(&request.descriptor, request.network, 1)?),
        }
    } else {
        None
    };

    Ok(Spend {
        psbt,
        definite,
        keys,
        change,
    })
}

fn check_transaction(psbt: &Psbt, path: &SpendPath, inputs: &[PsbtInput]) -> Result<()> {
    let transaction = &psbt.unsigned_tx;
    let mut listed: Vec<usize> = inputs.iter().map(|input| input.input_index).collect();

    listed.sort_unstable();
    listed.dedup();

    if listed.len() != inputs.len() || listed != (0..transaction.input.len()).collect::<Vec<_>>() {
        return Err(Error::new(
            "Every input must be listed once, and only this wallet's inputs can be spent",
        ));
    }

    let mut outpoints: Vec<_> = transaction
        .input
        .iter()
        .map(|input| input.previous_output)
        .collect();

    outpoints.sort_unstable();
    outpoints.dedup();

    if outpoints.len() != transaction.input.len() {
        return Err(Error::new("The transaction spends a coin twice"));
    }

    if transaction.version != Version::TWO {
        return Err(Error::new("The transaction must be version 2"));
    }

    if transaction.lock_time.to_consensus_u32() != path.lock_time {
        return Err(Error::new(
            "The transaction's lock time does not match the spend path",
        ));
    }

    if transaction
        .input
        .iter()
        .any(|input| input.sequence.to_consensus_u32() != path.sequence)
    {
        return Err(Error::new(
            "An input's sequence does not match the spend path",
        ));
    }

    Ok(())
}

// The path's signers among an address's keys, which are by position in the wallet.
pub(crate) fn path_signers(keys: &[PublicKey], path: &SpendPath) -> Result<Vec<PublicKey>> {
    path.signers
        .iter()
        .flat_map(|group| &group.keys)
        .map(|position| {
            keys.get(*position)
                .copied()
                .ok_or_else(|| Error::new(format!("The wallet has no key @{position}")))
        })
        .collect()
}

// Input weights count 64-byte Taproot signatures, which only SIGHASH_DEFAULT makes, and a wsh
// signature commits to the whole transaction.
pub(crate) const WSH_SIGHASH: EcdsaSighashType = EcdsaSighashType::All;
pub(crate) const TAPROOT_SIGHASH: TapSighashType = TapSighashType::Default;

pub(crate) enum Sighash {
    Ecdsa(EcdsaSighashType),
    Taproot(TapSighashType),
}

// What is wrong with a signature's sighash type, to read after "the signature".
pub(crate) fn sighash_problem(sighash: Sighash) -> Option<String> {
    match sighash {
        Sighash::Ecdsa(kind) if kind != WSH_SIGHASH => Some(format!("must use {WSH_SIGHASH}")),
        Sighash::Taproot(kind) if kind != TAPROOT_SIGHASH => {
            Some(format!("must use {TAPROOT_SIGHASH}"))
        }
        _ => None,
    }
}

fn check_sighash(sighash: Sighash) -> Result<()> {
    match sighash_problem(sighash) {
        Some(problem) => Err(Error::new(format!("Signatures {problem}"))),
        None => Ok(()),
    }
}
