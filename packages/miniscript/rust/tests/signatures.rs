mod common;

use std::str::FromStr;

use common::{address_script, compiled, signed, test_key, TestKey};
use miniscript::bitcoin::bip32::DerivationPath;
use miniscript::bitcoin::hashes::Hash;
use miniscript::bitcoin::hex::{DisplayHex, FromHex};
use miniscript::bitcoin::key::TapTweak;
use miniscript::bitcoin::psbt::{Psbt, PsbtSighashType};
use miniscript::bitcoin::secp256k1::{Keypair, Message, Secp256k1};
use miniscript::bitcoin::sighash::{EcdsaSighashType, TapSighashType};
use miniscript::bitcoin::taproot::TapNodeHash;
use miniscript::bitcoin::transaction::Version;
use miniscript::bitcoin::{
    absolute, Amount, OutPoint, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Txid, Witness,
};
use saffron_miniscript::analyze::Analysis;
use saffron_miniscript::compile::Context;
use saffron_miniscript::network::Network;
use saffron_miniscript::paths::{Branch, SpendPath};
use saffron_miniscript::psbt::{update_psbt, ChangeOutput, PsbtInput, PsbtRequest};
use saffron_miniscript::signatures::{
    collect_signatures, signing_hashes, CollectRequest, Collected, RawSignature, Scheme,
};

fn two_of_three(context: Context) -> (Analysis, Vec<TestKey>) {
    let keys: Vec<TestKey> = (1..=3).map(test_key).collect();
    let analysis = compiled(
        "thresh(2,pk(@0),pk(@1),pk(@2))",
        &[&keys[0], &keys[1], &keys[2]],
        context,
    );

    (analysis, keys)
}

fn path_where(analysis: &Analysis, matches: impl Fn(&SpendPath) -> bool) -> SpendPath {
    analysis
        .paths
        .iter()
        .find(|path| matches(path))
        .unwrap()
        .clone()
}

// A Taproot compile puts the unspendable internal key first, so positions differ from slots.
fn position(analysis: &Analysis, key: &TestKey) -> usize {
    analysis
        .keys
        .iter()
        .position(|wallet_key| wallet_key.expression == key.expression)
        .unwrap()
}

fn signed_by(analysis: &Analysis, keys: &[&TestKey]) -> SpendPath {
    let positions: Vec<usize> = keys.iter().map(|key| position(analysis, key)).collect();

    path_where(analysis, |path| {
        positions.iter().all(|position| {
            path.signers
                .iter()
                .any(|group| group.keys.contains(position))
        })
    })
}

// A transaction spending one coin at each (chain, index), each from a transaction of its own.
fn spending(analysis: &Analysis, path: &SpendPath, at: &[(usize, u32)]) -> PsbtRequest {
    let scripts: Vec<ScriptBuf> = at
        .iter()
        .map(|(chain, index)| address_script(analysis, *chain, *index))
        .collect();
    let transaction = Transaction {
        version: Version::TWO,
        lock_time: absolute::LockTime::from_consensus(path.lock_time),
        input: (1..=at.len())
            .map(|funding| TxIn {
                previous_output: OutPoint {
                    txid: Txid::from_str(&format!("{funding:064x}")).unwrap(),
                    vout: 0,
                },
                script_sig: ScriptBuf::new(),
                sequence: Sequence(path.sequence),
                witness: Witness::new(),
            })
            .collect(),
        output: vec![TxOut {
            value: Amount::from_sat(90_000),
            script_pubkey: scripts[0].clone(),
        }],
    };
    let mut psbt = Psbt::from_unsigned_tx(transaction).unwrap();

    for (input, script_pubkey) in psbt.inputs.iter_mut().zip(&scripts) {
        input.witness_utxo = Some(TxOut {
            value: Amount::from_sat(100_000),
            script_pubkey: script_pubkey.clone(),
        });
    }

    PsbtRequest {
        psbt: psbt.to_string(),
        descriptor: analysis.descriptor.clone(),
        network: Network::Regtest,
        path: path.clone(),
        inputs: at
            .iter()
            .enumerate()
            .map(|(input_index, (chain, index))| PsbtInput {
                input_index,
                chain: *chain,
                index: *index,
            })
            .collect(),
        change: None,
    }
}

fn one_coin(analysis: &Analysis, path: &SpendPath) -> PsbtRequest {
    spending(analysis, path, &[(0, 3)])
}

fn base(request: &PsbtRequest) -> String {
    update_psbt(request).unwrap()
}

fn collect(
    request: &PsbtRequest,
    psbts: Vec<String>,
    signatures: Vec<RawSignature>,
) -> Result<Collected, String> {
    collect_signatures(&CollectRequest {
        base: request.clone(),
        psbts,
        signatures,
        events: vec![],
    })
    .map_err(|error| error.0)
}

fn signers_of(collected: &Collected) -> Vec<(usize, usize)> {
    collected
        .signatures
        .iter()
        .map(|signature| (signature.input as usize, signature.key as usize))
        .collect()
}

// The secret is typed only by whoever broadcasts, so a hash path is complete once it's signed.
#[test]
fn counts_a_hash_path_complete_without_its_secret() {
    for context in [Context::Wsh, Context::Tr] {
        let key = test_key(1);
        let digest = "6c60f404f8167a38fc70eaf8aa17ac351023bef86bcb9d1086a19afe95bd5333";
        let analysis = compiled(&format!("and(pk(@0),sha256({digest}))"), &[&key], context);
        let path = path_where(&analysis, |_| true);
        let request = one_coin(&analysis, &path);

        assert!(!collect(&request, vec![], vec![]).unwrap().complete);
        assert!(
            collect(&request, vec![signed(&base(&request), &[&key])], vec![])
                .unwrap()
                .complete
        );
    }
}

#[test]
fn collects_signatures_signed_apart_from_psbts_and_raw() {
    for context in [Context::Wsh, Context::Tr] {
        let (analysis, keys) = two_of_three(context);
        let path = signed_by(&analysis, &[&keys[0], &keys[2]]);
        let request = spending(&analysis, &path, &[(0, 3), (1, 0)]);
        let first = signed(&base(&request), &[&keys[0]]);
        let third = signed(&base(&request), &[&keys[2]]);
        let (at_first, at_third) = (position(&analysis, &keys[0]), position(&analysis, &keys[2]));
        let alone = collect(&request, vec![first], vec![]).unwrap();

        assert_eq!(signers_of(&alone), vec![(0, at_first), (1, at_first)]);
        assert!(!alone.complete);

        let from_third = collect(&request, vec![third], vec![]).unwrap();
        let both = collect(
            &request,
            vec![],
            [alone.signatures, from_third.signatures].concat(),
        )
        .unwrap();

        assert_eq!(
            signers_of(&both),
            vec![(0, at_first), (0, at_third), (1, at_first), (1, at_third)]
        );
        assert!(both.complete);
    }
}

// Each event counts alone, so one that doesn't verify, even partly, leaves the others in.
#[test]
fn counts_each_event_only_when_all_of_it_verifies() {
    for context in [Context::Wsh, Context::Tr] {
        let (analysis, keys) = two_of_three(context);
        let path = signed_by(&analysis, &[&keys[0], &keys[2]]);
        let request = one_coin(&analysis, &path);
        let signatures_of = |key: &TestKey| {
            collect(&request, vec![signed(&base(&request), &[key])], vec![])
                .unwrap()
                .signatures
        };
        let (first, third) = (signatures_of(&keys[0]), signatures_of(&keys[2]));
        let at_first = position(&analysis, &keys[0]);
        let junk = RawSignature {
            key: at_first as u64,
            ..third[0].clone()
        };
        let past_any_input = RawSignature {
            input: u64::MAX,
            ..first[0].clone()
        };
        let events = |events: Vec<Vec<RawSignature>>| {
            collect_signatures(&CollectRequest {
                base: request.clone(),
                psbts: vec![],
                signatures: vec![],
                events,
            })
            .unwrap()
        };
        let partly = events(vec![
            first.clone(),
            vec![junk.clone()],
            vec![third[0].clone(), junk],
            vec![past_any_input],
            first.clone(),
        ]);

        assert_eq!(partly.counted, vec![true, false, false, false, true]);
        assert_eq!(signers_of(&partly), vec![(0, at_first)]);
        assert!(!partly.complete);

        let both = events(vec![first, third]);

        assert_eq!(both.counted, vec![true, true]);
        assert!(both.complete);
    }
}

#[test]
fn keeps_each_inputs_signers_apart() {
    let (analysis, keys) = two_of_three(Context::Wsh);
    let path = analysis.paths[0].clone();
    let request = spending(&analysis, &path, &[(0, 3), (1, 0)]);
    let mut first = Psbt::from_str(&signed(&base(&request), &[&keys[0]])).unwrap();
    let third = Psbt::from_str(&signed(&base(&request), &[&keys[2]])).unwrap();

    first.inputs[1] = third.inputs[1].clone();

    let collected = collect(&request, vec![first.to_string()], vec![]).unwrap();

    assert_eq!(
        signers_of(&collected),
        vec![
            (0, position(&analysis, &keys[0])),
            (1, position(&analysis, &keys[2]))
        ]
    );
    assert!(!collected.complete);
}

#[test]
fn refuses_a_signature_moved_to_another_input() {
    for context in [Context::Wsh, Context::Tr] {
        let (analysis, keys) = two_of_three(context);
        let path = signed_by(&analysis, &[&keys[1]]);
        let request = spending(&analysis, &path, &[(0, 3), (0, 3)]);
        let at = position(&analysis, &keys[1]);
        let signatures = collect(&request, vec![signed(&base(&request), &[&keys[1]])], vec![])
            .unwrap()
            .signatures;
        let moved = RawSignature {
            input: 1,
            ..signatures[0].clone()
        };

        assert_eq!(
            collect(&request, vec![], vec![moved]).unwrap_err(),
            format!("Input 1's signature from key @{at} doesn't verify")
        );
    }
}

#[test]
fn refuses_raw_signatures_that_do_not_fit() {
    let keys: Vec<TestKey> = (1..=3).map(test_key).collect();
    let analysis = compiled(
        "tr(@0/**,{pk(@1/**),pk(@2/**)})",
        &[&keys[0], &keys[1], &keys[2]],
        Context::Tr,
    );
    let path = path_where(&analysis, |path| {
        matches!(path.branch, Branch::Leaf { leaf: 0, .. })
    });
    let request = one_coin(&analysis, &path);
    let signature = collect(&request, vec![signed(&base(&request), &[&keys[1]])], vec![])
        .unwrap()
        .signatures[0]
        .clone();

    assert_eq!(signature.key, 1);
    assert_eq!(
        collect(
            &request,
            vec![],
            vec![RawSignature {
                key: 2,
                ..signature.clone()
            }]
        )
        .unwrap_err(),
        "Input 0's signature from key @2 is from a key that doesn't sign on this path"
    );
    assert_eq!(
        collect(
            &request,
            vec![],
            vec![RawSignature {
                input: 4,
                ..signature.clone()
            }]
        )
        .unwrap_err(),
        "This transaction has no input 4"
    );
    assert_eq!(
        collect(
            &request,
            vec![],
            vec![RawSignature {
                signature: "00".to_string(),
                ..signature
            }]
        )
        .unwrap_err(),
        "Input 0's signature from key @1 can't be read"
    );
}

// Signs the engine's digests as Saffron does, with each signer's key at each input's address.
fn signed_digests(
    request: &PsbtRequest,
    analysis: &Analysis,
    signers: &[&TestKey],
) -> Vec<RawSignature> {
    let secp = &Secp256k1::new();
    let hashes = signing_hashes(request).unwrap();

    assert_eq!(
        hashes.txid,
        Psbt::from_str(&request.psbt)
            .unwrap()
            .unsigned_tx
            .compute_txid()
            .to_string()
    );

    hashes
        .hashes
        .iter()
        .flat_map(|hash| {
            let input = &request.inputs[hash.input];
            let digest = Message::from_digest(<[u8; 32]>::from_hex(&hash.hash).unwrap());

            signers.iter().map(move |signer| {
                let path = format!("m/87'/1'/0'/{}/{}", input.chain, input.index);
                let private_key = signer
                    .master
                    .derive_priv(secp, &DerivationPath::from_str(&path).unwrap())
                    .unwrap()
                    .private_key;
                let keypair = Keypair::from_secret_key(secp, &private_key);
                let signature = match &hash.scheme {
                    Scheme::Ecdsa => {
                        let mut bytes = secp
                            .sign_ecdsa(&digest, &private_key)
                            .serialize_der()
                            .to_vec();

                        bytes.push(EcdsaSighashType::All as u8);
                        bytes
                    }
                    Scheme::Schnorr => {
                        secp.sign_schnorr_no_aux_rand(&digest, &keypair)[..].to_vec()
                    }
                    Scheme::KeyPath { merkle_root } => {
                        let root = <[u8; 32]>::from_hex(merkle_root)
                            .ok()
                            .map(TapNodeHash::from_byte_array);
                        let tweaked = keypair.tap_tweak(secp, root).to_keypair();

                        secp.sign_schnorr_no_aux_rand(&digest, &tweaked)[..].to_vec()
                    }
                };

                RawSignature {
                    input: hash.input as u64,
                    key: position(analysis, signer) as u64,
                    signature: signature.to_lower_hex_string(),
                }
            })
        })
        .collect()
}

#[test]
fn signs_the_digests_it_gives_on_every_kind_of_path() {
    for context in [Context::Wsh, Context::Tr] {
        let (analysis, keys) = two_of_three(context);
        let path = signed_by(&analysis, &[&keys[0], &keys[2]]);
        let request = spending(&analysis, &path, &[(0, 3), (1, 0)]);
        let signatures = signed_digests(&request, &analysis, &[&keys[0], &keys[2]]);
        let collected = collect(&request, vec![], signatures.clone()).unwrap();

        assert_eq!(collected.signatures.len(), 4);
        assert!(collected.complete);
    }

    let primary = test_key(1);
    let recovery = test_key(2);
    let analysis = compiled(
        "or(99@pk(@0),1@and(pk(@1),older(10)))",
        &[&primary, &recovery],
        Context::Tr,
    );
    let key_path = path_where(&analysis, |path| path.branch == Branch::Key);
    let request = spending(&analysis, &key_path, &[(0, 3), (1, 7)]);
    let collected = collect(
        &request,
        vec![],
        signed_digests(&request, &analysis, &[&primary]),
    )
    .unwrap();

    assert_eq!(signers_of(&collected), vec![(0, 0), (1, 0)]);
    assert!(collected.complete);
}

#[test]
fn collects_a_key_path_signature_on_any_input() {
    let primary = test_key(1);
    let recovery = test_key(2);
    let analysis = compiled(
        "or(99@pk(@0),1@and(pk(@1),older(10)))",
        &[&primary, &recovery],
        Context::Tr,
    );
    let key_path = path_where(&analysis, |path| path.branch == Branch::Key);
    let leaf_path = path_where(&analysis, |path| path.branch != Branch::Key);
    let request = spending(&analysis, &key_path, &[(0, 3), (1, 7)]);
    let collected = collect(&request, vec![signed(&base(&request), &[&primary])], vec![]).unwrap();

    assert_eq!(signers_of(&collected), vec![(0, 0), (1, 0)]);
    assert!(collected.complete);

    let key_signature = Psbt::from_str(&signed(&base(&request), &[&primary]))
        .unwrap()
        .inputs[1]
        .tap_key_sig;
    let leaf_request = spending(&analysis, &leaf_path, &[(0, 3), (1, 7)]);
    let mut on_leaf = Psbt::from_str(&base(&leaf_request)).unwrap();

    on_leaf.inputs[1].tap_key_sig = key_signature;

    let off_path = collect(&leaf_request, vec![on_leaf.to_string()], vec![]).unwrap();

    assert!(off_path.signatures.is_empty());
    assert!(Psbt::from_str(&off_path.psbt).unwrap().inputs[1]
        .tap_key_sig
        .is_none());
}

#[test]
fn leaves_signatures_for_other_leaves_and_keys_behind() {
    let keys: Vec<TestKey> = (1..=3).map(test_key).collect();
    let analysis = compiled(
        "tr(@0/**,{pk(@1/**),pk(@2/**)})",
        &[&keys[0], &keys[1], &keys[2]],
        Context::Tr,
    );
    let first_leaf = path_where(&analysis, |path| {
        matches!(path.branch, Branch::Leaf { leaf: 0, .. })
    });
    let second_leaf = path_where(&analysis, |path| {
        matches!(path.branch, Branch::Leaf { leaf: 1, .. })
    });
    let signed_second = signed(
        &base(&one_coin(&analysis, &second_leaf)),
        &[&keys[2], &keys[0]],
    );
    let collected = collect(
        &one_coin(&analysis, &first_leaf),
        vec![signed_second],
        vec![],
    )
    .unwrap();
    let psbt = Psbt::from_str(&collected.psbt).unwrap();

    assert!(collected.signatures.is_empty());
    assert!(psbt.inputs[0].tap_script_sigs.is_empty());
    assert!(psbt.inputs[0].tap_key_sig.is_none());
}

#[test]
fn refuses_a_psbt_for_another_transaction() {
    let (analysis, keys) = two_of_three(Context::Wsh);
    let path = analysis.paths[0].clone();
    let request = one_coin(&analysis, &path);
    let mut other = Psbt::from_str(&base(&request)).unwrap();

    other.unsigned_tx.output[0].value = Amount::from_sat(80_000);

    let error = collect(
        &request,
        vec![signed(&other.to_string(), &[&keys[0]])],
        vec![],
    )
    .unwrap_err();

    assert_eq!(error, "This PSBT is for a different transaction");
}

#[test]
fn refuses_a_signature_that_does_not_verify() {
    for context in [Context::Wsh, Context::Tr] {
        let (analysis, keys) = two_of_three(context);
        let path = signed_by(&analysis, &[&keys[1]]);
        let request = one_coin(&analysis, &path);
        let psbt = base(&request);
        let mut moved = Psbt::from_str(&psbt).unwrap();

        moved.unsigned_tx.output[0].value = Amount::from_sat(80_000);

        let from_other = Psbt::from_str(&signed(&moved.to_string(), &[&keys[1]])).unwrap();
        let mut forged = Psbt::from_str(&psbt).unwrap();

        forged.inputs[0].partial_sigs = from_other.inputs[0].partial_sigs.clone();
        forged.inputs[0].tap_script_sigs = from_other.inputs[0].tap_script_sigs.clone();

        let error = collect(&request, vec![forged.to_string()], vec![]).unwrap_err();

        assert_eq!(
            error,
            format!(
                "Input 0's signature from key @{} doesn't verify",
                position(&analysis, &keys[1])
            )
        );
    }
}

#[test]
fn refuses_signatures_with_another_sighash_type() {
    let (analysis, keys) = two_of_three(Context::Tr);
    let path = signed_by(&analysis, &[&keys[0]]);
    let request = one_coin(&analysis, &path);
    let mut psbt = Psbt::from_str(&base(&request)).unwrap();

    psbt.inputs[0].sighash_type = Some(PsbtSighashType::from(TapSighashType::All));

    assert_eq!(
        collect(
            &request,
            vec![signed(&psbt.to_string(), &[&keys[0]])],
            vec![]
        )
        .unwrap_err(),
        format!(
            "Input 0's signature from key @{} must use SIGHASH_DEFAULT",
            position(&analysis, &keys[0])
        )
    );

    let (analysis, keys) = two_of_three(Context::Wsh);
    let path = analysis.paths[0].clone();
    let request = one_coin(&analysis, &path);
    let mut psbt = Psbt::from_str(&base(&request)).unwrap();

    psbt.inputs[0].sighash_type =
        Some(PsbtSighashType::from(EcdsaSighashType::AllPlusAnyoneCanPay));

    assert_eq!(
        collect(
            &request,
            vec![signed(&psbt.to_string(), &[&keys[0]])],
            vec![]
        )
        .unwrap_err(),
        format!(
            "Input 0's signature from key @{} must use SIGHASH_ALL",
            position(&analysis, &keys[0])
        )
    );
}

#[test]
fn refuses_a_transaction_that_spends_a_coin_twice() {
    let (analysis, _) = two_of_three(Context::Wsh);
    let path = analysis.paths[0].clone();
    let mut request = spending(&analysis, &path, &[(0, 3), (0, 3)]);
    let mut psbt = Psbt::from_str(&request.psbt).unwrap();

    psbt.unsigned_tx.input[1].previous_output = psbt.unsigned_tx.input[0].previous_output;
    request.psbt = psbt.to_string();

    assert_eq!(
        update_psbt(&request).unwrap_err().0,
        "The transaction spends a coin twice"
    );
}

#[test]
fn refuses_an_address_index_out_of_range() {
    for context in [Context::Wsh, Context::Tr] {
        let (analysis, _) = two_of_three(context);
        let mut request = one_coin(&analysis, &analysis.paths[0]);

        request.inputs[0].index = 1 << 31;

        assert_eq!(
            update_psbt(&request).unwrap_err().0,
            "Address index 2147483648 is out of range"
        );
    }
}

#[test]
fn marks_the_change_output_with_its_key_origins() {
    for context in [Context::Wsh, Context::Tr] {
        let (analysis, _) = two_of_three(context);
        let mut request = one_coin(&analysis, &analysis.paths[0]);
        let mut psbt = Psbt::from_str(&request.psbt).unwrap();

        psbt.unsigned_tx.output.push(TxOut {
            value: Amount::from_sat(5_000),
            script_pubkey: address_script(&analysis, 1, 5),
        });
        psbt.outputs.push(Default::default());
        request.psbt = psbt.to_string();
        request.change = Some(ChangeOutput {
            output_index: 1,
            index: 5,
        });

        let updated = Psbt::from_str(&update_psbt(&request).unwrap()).unwrap();
        let origins = |index: usize| {
            updated.outputs[index].bip32_derivation.len()
                + updated.outputs[index].tap_key_origins.len()
        };

        assert_eq!(origins(0), 0);
        assert!(origins(1) >= 3);

        request.change = Some(ChangeOutput {
            output_index: 0,
            index: 5,
        });

        assert!(update_psbt(&request)
            .unwrap_err()
            .0
            .contains("not at this wallet's change address"));
    }
}
