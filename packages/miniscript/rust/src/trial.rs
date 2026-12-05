use miniscript::bitcoin::absolute;
use miniscript::bitcoin::ecdsa;
use miniscript::bitcoin::hashes::{hash160, ripemd160, sha256};
use miniscript::bitcoin::secp256k1::{ecdsa::Signature as EcdsaSignature, schnorr};
use miniscript::bitcoin::taproot::{self, TapLeafHash};
use miniscript::bitcoin::{PublicKey, Sequence, XOnlyPublicKey};
use miniscript::descriptor::DefiniteDescriptorKey;
use miniscript::{hash256, Descriptor, Preimage32, Satisfier, ToPublicKey};

use crate::analyze::Wallet;
use crate::derive::{wallet_chain, Address};
use crate::error::Result;
use crate::paths::{Branch, HashKind, SpendPath};
use crate::psbt::{path_signers, TAPROOT_SIGHASH, WSH_SIGHASH};

// The paths a spend can be finalized along once their signers have signed and, for a hash lock,
// the secret is given.
pub fn signable_paths(wallet: &Wallet, paths: &[SpendPath]) -> Result<Vec<usize>> {
    let first = wallet_chain(wallet, 0)?.at(0)?;

    signable_paths_for_first(&first, paths)
}

pub fn signable_paths_for_first(first: &Address, paths: &[SpendPath]) -> Result<Vec<usize>> {
    let mut signable = Vec::new();

    for (position, path) in paths.iter().enumerate() {
        if satisfiable(&first.descriptor, path, &path_signers(&first.keys, path)?)? {
            signable.push(position);
        }
    }

    Ok(signable)
}

// Whether finalizing along the path would succeed once these keys have signed and the path's
// secrets are known. It satisfies the way the PSBT finalizer does, with stand-in signatures and
// secrets: a key path by its signature, a leaf by its own script, a wsh script whole. Each refuses
// a signature that whoever learns a hash preimage could swap out.
pub fn satisfiable(
    definite: &Descriptor<DefiniteDescriptorKey>,
    path: &SpendPath,
    signed: &[PublicKey],
) -> Result<bool> {
    let trial = Trial { path, signed };
    let satisfier = (
        &trial,
        Sequence::from_consensus(path.sequence),
        absolute::LockTime::from_consensus(path.lock_time),
    );

    Ok(match (&path.branch, definite) {
        (Branch::Key, Descriptor::Tr(_)) => !signed.is_empty(),
        (Branch::Leaf { leaf, .. }, Descriptor::Tr(tr)) => tr
            .leaves()
            .nth(*leaf)
            .is_some_and(|leaf| leaf.miniscript().satisfy(satisfier).is_ok()),
        (Branch::Script, Descriptor::Wsh(_)) => definite.get_satisfaction(satisfier).is_ok(),
        _ => false,
    })
}

struct Trial<'a> {
    path: &'a SpendPath,
    signed: &'a [PublicKey],
}

impl Trial<'_> {
    fn has_signed(&self, key: &DefiniteDescriptorKey) -> bool {
        self.signed.contains(&key.to_public_key())
    }

    fn knows(&self, kind: HashKind, digest: String) -> Option<Preimage32> {
        self.path
            .hashes
            .iter()
            .any(|hash| hash.kind == kind && hash.digest == digest)
            .then_some([0; 32])
    }
}

impl Satisfier<DefiniteDescriptorKey> for Trial<'_> {
    fn lookup_ecdsa_sig(&self, key: &DefiniteDescriptorKey) -> Option<ecdsa::Signature> {
        let signature = EcdsaSignature::from_compact(&[1; 64]).ok()?;

        self.has_signed(key).then_some(ecdsa::Signature {
            signature,
            sighash_type: WSH_SIGHASH,
        })
    }

    fn lookup_tap_leaf_script_sig(
        &self,
        key: &DefiniteDescriptorKey,
        _: &TapLeafHash,
    ) -> Option<taproot::Signature> {
        let x_only: XOnlyPublicKey = key.to_x_only_pubkey();
        let signed = self
            .signed
            .iter()
            .any(|signer| XOnlyPublicKey::from(signer.inner) == x_only);

        signed.then(stand_in_schnorr)?
    }

    fn lookup_sha256(&self, hash: &sha256::Hash) -> Option<Preimage32> {
        self.knows(HashKind::Sha256, hash.to_string())
    }

    fn lookup_hash256(&self, hash: &hash256::Hash) -> Option<Preimage32> {
        self.knows(HashKind::Hash256, hash.to_string())
    }

    fn lookup_ripemd160(&self, hash: &ripemd160::Hash) -> Option<Preimage32> {
        self.knows(HashKind::Ripemd160, hash.to_string())
    }

    fn lookup_hash160(&self, hash: &hash160::Hash) -> Option<Preimage32> {
        self.knows(HashKind::Hash160, hash.to_string())
    }
}

fn stand_in_schnorr() -> Option<taproot::Signature> {
    Some(taproot::Signature {
        signature: schnorr::Signature::from_slice(&[1; 64]).ok()?,
        sighash_type: TAPROOT_SIGHASH,
    })
}
