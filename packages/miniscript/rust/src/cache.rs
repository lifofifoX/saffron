use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock};

use miniscript::bitcoin::secp256k1::{Secp256k1, VerifyOnly};

use crate::analyze::{parse_wallet, Wallet};
use crate::derive::{no_chain, wallet_chain, Chain};
use crate::error::Result;
use crate::network::Network;
use crate::paths::{spend_paths_for_first, SpendPath};

const CAPACITY: usize = 8;

struct Entry {
    key: (Network, String),
    wallet: Arc<Wallet>,
    chains: [Option<Arc<Chain>>; 2],
    paths: Option<Arc<Vec<SpendPath>>>,
}

static SECP: OnceLock<Secp256k1<VerifyOnly>> = OnceLock::new();
static WALLETS: OnceLock<Mutex<VecDeque<Entry>>> = OnceLock::new();

pub fn secp() -> &'static Secp256k1<VerifyOnly> {
    SECP.get_or_init(Secp256k1::verification_only)
}

fn cache() -> &'static Mutex<VecDeque<Entry>> {
    WALLETS.get_or_init(|| Mutex::new(VecDeque::with_capacity(CAPACITY)))
}

fn touch_entry<'a>(
    entries: &'a mut VecDeque<Entry>,
    network: Network,
    descriptor: &str,
) -> Option<&'a mut Entry> {
    let position = entries
        .iter()
        .position(|entry| entry.key.0 == network && entry.key.1 == descriptor)?;

    if position + 1 < entries.len() {
        if let Some(entry) = entries.remove(position) {
            entries.push_back(entry);
        }
    }

    entries.back_mut()
}

pub fn wallet_for(descriptor: &str, network: Network) -> Result<Arc<Wallet>> {
    let trimmed = descriptor.trim();

    {
        let mut entries = cache().lock().unwrap_or_else(|error| error.into_inner());
        if let Some(entry) = touch_entry(&mut entries, network, trimmed) {
            return Ok(Arc::clone(&entry.wallet));
        }
    }

    let wallet = Arc::new(parse_wallet(trimmed, network)?);
    let mut entries = cache().lock().unwrap_or_else(|error| error.into_inner());

    if let Some(entry) = touch_entry(&mut entries, network, trimmed) {
        return Ok(Arc::clone(&entry.wallet));
    }

    if entries.len() == CAPACITY {
        entries.pop_front();
    }

    entries.push_back(Entry {
        key: (network, trimmed.to_string()),
        wallet: Arc::clone(&wallet),
        chains: [None, None],
        paths: None,
    });

    Ok(wallet)
}

pub fn chain_for(descriptor: &str, network: Network, chain: usize) -> Result<Arc<Chain>> {
    if chain >= 2 {
        return Err(no_chain(chain));
    }

    let trimmed = descriptor.trim();

    {
        let mut entries = cache().lock().unwrap_or_else(|error| error.into_inner());
        if let Some(entry) = touch_entry(&mut entries, network, trimmed) {
            if let Some(existing) = &entry.chains[chain] {
                return Ok(Arc::clone(existing));
            }
        }
    }

    let wallet = wallet_for(trimmed, network)?;
    let built = Arc::new(wallet_chain(&wallet, chain)?);
    let mut entries = cache().lock().unwrap_or_else(|error| error.into_inner());

    if let Some(entry) = touch_entry(&mut entries, network, trimmed) {
        let slot = &mut entry.chains[chain];
        return Ok(Arc::clone(slot.get_or_insert_with(|| Arc::clone(&built))));
    }

    Ok(built)
}

pub fn spend_paths_for(descriptor: &str, network: Network) -> Result<Arc<Vec<SpendPath>>> {
    let trimmed = descriptor.trim();

    {
        let mut entries = cache().lock().unwrap_or_else(|error| error.into_inner());
        if let Some(entry) = touch_entry(&mut entries, network, trimmed) {
            if let Some(existing) = &entry.paths {
                return Ok(Arc::clone(existing));
            }
        }
    }

    let wallet = wallet_for(trimmed, network)?;
    let receive = chain_for(trimmed, network, 0)?;
    let first = receive.at(0)?;
    let computed = Arc::new(spend_paths_for_first(
        &wallet.descriptor,
        &wallet.keys,
        &first,
    )?);
    let mut entries = cache().lock().unwrap_or_else(|error| error.into_inner());

    if let Some(entry) = touch_entry(&mut entries, network, trimmed) {
        return Ok(Arc::clone(
            entry.paths.get_or_insert_with(|| Arc::clone(&computed)),
        ));
    }

    Ok(computed)
}
