use miniscript::descriptor::DescriptorPublicKey;
use miniscript::policy::Semantic;

use crate::error::{Error, Result};

// Consensus reads only the type flag (bit 22) and the low 16 bits of a relative lock. With the
// flag set, the low bits count 512-second units of median time past instead of blocks.
const RELATIVE_LOCK_BITS: u32 = 0x0040_ffff;
const RELATIVE_TIME_FLAG: u32 = 0x0040_0000;
const RELATIVE_VALUE_BITS: u32 = 0x0000_ffff;
const ABSOLUTE_TIME_THRESHOLD: u32 = 500_000_000;
// Miniscript and Bitcoin Core read after(n) only below 2^31, so a later date wouldn't carry over.
const ABSOLUTE_LOCK_LIMIT: u64 = 0x8000_0000;

// rust-miniscript refuses such a date while it parses, with the limit in hexadecimal, so the text
// is checked before it is parsed, to say what the limit means.
pub fn check_written_dates(text: &str) -> Result<()> {
    for (start, opening) in text.match_indices("after(") {
        let in_a_longer_name =
            text[..start].ends_with(|before: char| before.is_ascii_alphanumeric() || before == '_');

        if in_a_longer_name {
            continue;
        }

        let digits: String = text[start + opening.len()..]
            .chars()
            .take_while(char::is_ascii_digit)
            .collect();
        let past_limit = !digits.is_empty()
            && digits
                .parse::<u64>()
                .map_or(true, |after| after >= ABSOLUTE_LOCK_LIMIT);

        if past_limit {
            return Err(Error::new(format!(
                "after({digits}) is past 19 January 2038, which other wallets can't read"
            )));
        }
    }

    Ok(())
}

pub fn check_timelocks(policy: &Semantic<DescriptorPublicKey>) -> Result<()> {
    for older in policy.relative_timelocks() {
        if older & !RELATIVE_LOCK_BITS != 0 {
            return Err(Error::new(format!(
                "older({older}) uses bits consensus ignores, so its real delay is shorter than written"
            )));
        }

        if older & RELATIVE_VALUE_BITS == 0 {
            return Err(Error::new(format!("older({older}) has no delay")));
        }
    }

    Ok(())
}

pub fn is_relative_time(older: u32) -> bool {
    older & RELATIVE_TIME_FLAG != 0
}

pub fn is_absolute_time(after: u32) -> bool {
    after >= ABSOLUTE_TIME_THRESHOLD
}
