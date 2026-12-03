use std::fmt;

use miniscript::descriptor::checksum;
use miniscript::{ParseError, ParseTreeError};

#[derive(Debug, PartialEq)]
pub struct Error(pub String);

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(message: impl Into<String>) -> Self {
        Error(message.into())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

// A parser's position counts in the text the engine was handed, with a key where each @ was, and
// a portal hands it its member's text without its spaces and with each name as its @. So a refusal
// about a text's brackets and characters says what is wrong and not where.
impl From<miniscript::Error> for Error {
    fn from(error: miniscript::Error) -> Self {
        let miniscript::Error::Parse(ParseError::Tree(tree_error)) = &error else {
            return Error(error.to_string());
        };

        Error(match tree_error {
            ParseTreeError::Checksum(checksum::Error::InvalidCharacter { ch, .. }) => {
                format!("invalid character {ch:?}")
            }
            ParseTreeError::ExpectedParenOrComma { ch, .. } => {
                format!("invalid character `{ch}`; expected comma or close-paren")
            }
            ParseTreeError::UnmatchedOpenParen { ch, .. } => format!("`{ch}` not closed"),
            ParseTreeError::UnmatchedCloseParen { ch, .. } => format!("`{ch}` not opened"),
            ParseTreeError::MismatchedParens {
                open_ch, close_ch, ..
            } => format!("`{open_ch}` closed by `{close_ch}`"),
            ParseTreeError::IllegalCurlyBrace { .. } => {
                "illegal `{` (Taproot branches not allowed here)".to_string()
            }
            ParseTreeError::MultipleSeparators { separator, .. } => {
                format!("separator '{separator}' occurred multiple times")
            }
            ParseTreeError::TrailingCharacter { ch, .. } => format!("trailing data `{ch}...`"),
            _ => error.to_string(),
        })
    }
}

macro_rules! from_error {
    ($($source:ty),* $(,)?) => {
        $(impl From<$source> for Error {
            fn from(error: $source) -> Self {
                Error(error.to_string())
            }
        })*
    };
}

from_error!(
    miniscript::descriptor::NonDefiniteKeyError,
    miniscript::descriptor::DescriptorKeyParseError,
    miniscript::policy::compiler::CompilerError,
    miniscript::psbt::Error,
    miniscript::psbt::UtxoUpdateError,
    miniscript::bitcoin::psbt::Error,
    miniscript::bitcoin::psbt::PsbtParseError,
    miniscript::bitcoin::bip32::Error,
    miniscript::bitcoin::secp256k1::Error,
    serde_json::Error,
);
