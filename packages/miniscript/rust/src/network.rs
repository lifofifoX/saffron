use miniscript::bitcoin::{Network as BitcoinNetwork, NetworkKind};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Network {
    Mainnet,
    Regtest,
}

impl Network {
    pub fn bitcoin(self) -> BitcoinNetwork {
        match self {
            Network::Mainnet => BitcoinNetwork::Bitcoin,
            Network::Regtest => BitcoinNetwork::Regtest,
        }
    }

    pub fn kind(self) -> NetworkKind {
        match self {
            Network::Mainnet => NetworkKind::Main,
            Network::Regtest => NetworkKind::Test,
        }
    }

    pub fn coin_type(self) -> u32 {
        match self {
            Network::Mainnet => 0,
            Network::Regtest => 1,
        }
    }
}
