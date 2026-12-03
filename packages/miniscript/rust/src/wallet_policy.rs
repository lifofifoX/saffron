use miniscript::descriptor::DescriptorPublicKey;
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::keys::{key_info, RECEIVE_AND_CHANGE};

#[derive(Debug, Deserialize, Serialize)]
pub struct WalletPolicy {
    pub template: String,
    pub keys: Vec<String>,
}

// BIP388: each key becomes @i/** in the template, and its origin and xpub go in the key list.
pub fn wallet_policy(descriptor: &str, keys: &[DescriptorPublicKey]) -> Result<WalletPolicy> {
    let (body, _) = descriptor.split_once('#').unwrap_or((descriptor, ""));
    let mut template = body.to_string();
    let mut key_expressions = Vec::new();

    for (index, key) in keys.iter().enumerate() {
        template = template.replace(&key.to_string(), &format!("@{index}/**"));
        key_expressions.push(key_info(key)?.expression);
    }

    Ok(WalletPolicy {
        template,
        keys: key_expressions,
    })
}

// Replaces @i and @i/** with the key and its receive and change ending. Every listed key must be
// used. The keys go in as written: the caller has checked that each is one key.
pub fn substitute_keys(text: &str, keys: &[String]) -> Result<String> {
    let mut result = String::with_capacity(text.len());
    let mut used = vec![false; keys.len()];
    let mut rest = text;

    while let Some(start) = rest.find('@') {
        result.push_str(&rest[..start]);

        // In policies, 99@pk(...) gives a branch's probability; only an @ after a non-digit is a key.
        if rest[..start].ends_with(|character: char| character.is_ascii_digit()) {
            result.push('@');
            rest = &rest[start + 1..];
            continue;
        }

        let after_marker = &rest[start + 1..];
        let digits = after_marker
            .chars()
            .take_while(char::is_ascii_digit)
            .count();

        if digits == 0 {
            return Err(Error::new(
                "A key placeholder must be @ followed by a number",
            ));
        }

        let index: usize = after_marker[..digits]
            .parse()
            .map_err(|_| Error::new("A key placeholder number is too large"))?;
        let key = keys
            .get(index)
            .ok_or_else(|| Error::new(format!("@{index} has no key")))?;

        rest = &after_marker[digits..];

        if let Some(stripped) = rest.strip_prefix("/**") {
            rest = stripped;
        } else if rest.starts_with('/') {
            return Err(Error::new(format!(
                "Write @{index} or @{index}/**, without another path"
            )));
        }

        result.push_str(key);
        result.push_str(RECEIVE_AND_CHANGE);
        used[index] = true;
    }

    result.push_str(rest);

    if let Some(unused) = used.iter().position(|was_used| !was_used) {
        return Err(Error::new(format!("@{unused} is not used")));
    }

    Ok(result)
}
