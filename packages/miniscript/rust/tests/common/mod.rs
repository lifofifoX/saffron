// Each test file uses some of these helpers.
#![allow(dead_code)]

use std::str::FromStr;

use miniscript::bitcoin::bip32::{DerivationPath, Xpriv, Xpub};
use miniscript::bitcoin::psbt::Psbt;
use miniscript::bitcoin::secp256k1::Secp256k1;
use miniscript::bitcoin::transaction::Version;
use miniscript::bitcoin::{
    absolute, Amount, NetworkKind, OutPoint, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Txid,
    Witness,
};
use saffron_miniscript::analyze::parse_wallet;
use saffron_miniscript::analyze::{analyze, Analysis};
use saffron_miniscript::compile::{compile, CompileRequest, Context};
use saffron_miniscript::derive::wallet_chain;
use saffron_miniscript::network::Network;
use saffron_miniscript::paths::SpendPath;
use saffron_miniscript::psbt::{FinalizeRequest, PsbtInput, PsbtRequest};

pub struct TestKey {
    pub master: Xpriv,
    pub expression: String,
}

pub fn test_key(seed: u8) -> TestKey {
    let secp = Secp256k1::new();
    let master = Xpriv::new_master(NetworkKind::Test, &[seed; 32]).unwrap();
    let path = DerivationPath::from_str("m/87'/1'/0'").unwrap();
    let account = Xpub::from_priv(&secp, &master.derive_priv(&secp, &path).unwrap());

    TestKey {
        expression: format!("[{}/87'/1'/0']{}", master.fingerprint(&secp), account),
        master,
    }
}

pub fn compiled(text: &str, keys: &[&TestKey], context: Context) -> Analysis {
    let request = CompileRequest {
        text: text.to_string(),
        keys: keys.iter().map(|key| key.expression.clone()).collect(),
        context,
        network: Network::Regtest,
    };

    analyze(&compile(&request).unwrap(), Network::Regtest).unwrap()
}

pub fn spending_psbt(analysis: &Analysis, path: &SpendPath, chain: usize, index: u32) -> String {
    let script_pubkey = address_script(analysis, chain, index);
    let transaction = Transaction {
        version: Version::TWO,
        lock_time: absolute::LockTime::from_consensus(path.lock_time),
        input: vec![TxIn {
            previous_output: OutPoint {
                txid: Txid::from_str(
                    "1111111111111111111111111111111111111111111111111111111111111111",
                )
                .unwrap(),
                vout: 0,
            },
            script_sig: ScriptBuf::new(),
            sequence: Sequence(path.sequence),
            witness: Witness::new(),
        }],
        output: vec![TxOut {
            value: Amount::from_sat(90_000),
            script_pubkey: script_pubkey.clone(),
        }],
    };
    let mut psbt = Psbt::from_unsigned_tx(transaction).unwrap();

    psbt.inputs[0].witness_utxo = Some(TxOut {
        value: Amount::from_sat(100_000),
        script_pubkey,
    });

    psbt.to_string()
}

pub fn request(
    analysis: &Analysis,
    path: &SpendPath,
    psbt: String,
    chain: usize,
    index: u32,
) -> PsbtRequest {
    PsbtRequest {
        psbt,
        descriptor: analysis.descriptor.clone(),
        network: Network::Regtest,
        path: path.clone(),
        inputs: vec![PsbtInput {
            input_index: 0,
            chain,
            index,
        }],
        change: None,
    }
}

pub fn signed(psbt: &str, signers: &[&TestKey]) -> String {
    let secp = Secp256k1::new();
    let mut psbt = Psbt::from_str(psbt).unwrap();

    for signer in signers {
        psbt.sign(&signer.master, &secp).unwrap();
    }

    psbt.to_string()
}

pub fn without_secrets(base: PsbtRequest) -> FinalizeRequest {
    FinalizeRequest {
        base,
        preimages: vec![],
    }
}

pub fn address_script(analysis: &Analysis, chain: usize, index: u32) -> ScriptBuf {
    let wallet = parse_wallet(&analysis.descriptor, Network::Regtest).unwrap();

    wallet_chain(&wallet, chain)
        .unwrap()
        .at(index)
        .unwrap()
        .descriptor
        .script_pubkey()
}
