use miniscript::bitcoin::hashes::{hash160, ripemd160, sha256, sha256d, Hash};
use miniscript::bitcoin::hex::FromHex;
use miniscript::bitcoin::psbt::Input;
use miniscript::hash256;

use crate::error::{Error, Result};
use crate::paths::{HashKind, HashLock, SpendPath};

// The secrets a spend along the path reveals: exactly one for each of its hash locks, 32 bytes
// each, as miniscript's hash fragments require.
pub fn path_secrets(path: &SpendPath, preimages: &[String]) -> Result<Vec<(HashKind, [u8; 32])>> {
    let secrets = preimages
        .iter()
        .map(|text| {
            Vec::<u8>::from_hex(text)
                .ok()
                .and_then(|bytes| <[u8; 32]>::try_from(bytes).ok())
                .ok_or_else(|| {
                    Error::new("Each secret must be 32 bytes, written as 64 hex characters")
                })
        })
        .collect::<Result<Vec<_>>>()?;

    if secrets
        .iter()
        .any(|secret| !path.hashes.iter().any(|lock| opens(lock, secret)))
    {
        return Err(Error::new(
            "A secret doesn't match any hash lock on this path",
        ));
    }

    path.hashes
        .iter()
        .map(|lock| {
            secrets
                .iter()
                .find(|secret| opens(lock, secret))
                .map(|secret| (lock.kind.clone(), *secret))
                .ok_or_else(|| {
                    Error::new(format!(
                        "This spend needs the secret for {}({})",
                        fragment(&lock.kind),
                        lock.digest
                    ))
                })
        })
        .collect()
}

// Replaces whatever preimages the input held with exactly these.
pub fn put_secrets(input: &mut Input, secrets: &[(HashKind, [u8; 32])]) {
    input.sha256_preimages.clear();
    input.hash256_preimages.clear();
    input.ripemd160_preimages.clear();
    input.hash160_preimages.clear();

    for (kind, secret) in secrets {
        let value = secret.to_vec();

        match kind {
            HashKind::Sha256 => {
                input
                    .sha256_preimages
                    .insert(sha256::Hash::hash(secret), value);
            }
            HashKind::Hash256 => {
                input
                    .hash256_preimages
                    .insert(sha256d::Hash::hash(secret), value);
            }
            HashKind::Ripemd160 => {
                input
                    .ripemd160_preimages
                    .insert(ripemd160::Hash::hash(secret), value);
            }
            HashKind::Hash160 => {
                input
                    .hash160_preimages
                    .insert(hash160::Hash::hash(secret), value);
            }
        }
    }
}

fn opens(lock: &HashLock, secret: &[u8; 32]) -> bool {
    let digest = match lock.kind {
        HashKind::Sha256 => sha256::Hash::hash(secret).to_string(),
        HashKind::Hash256 => hash256::Hash::hash(secret).to_string(),
        HashKind::Ripemd160 => ripemd160::Hash::hash(secret).to_string(),
        HashKind::Hash160 => hash160::Hash::hash(secret).to_string(),
    };

    digest == lock.digest
}

// The lock as miniscript writes it, which is also how Saffron and the portal name it.
fn fragment(kind: &HashKind) -> &'static str {
    match kind {
        HashKind::Sha256 => "sha256",
        HashKind::Hash256 => "hash256",
        HashKind::Ripemd160 => "ripemd160",
        HashKind::Hash160 => "hash160",
    }
}
