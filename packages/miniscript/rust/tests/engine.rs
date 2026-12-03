mod common;

use std::str::FromStr;

use common::{compiled, request, signed, spending_psbt, test_key, without_secrets, TestKey};
use miniscript::bitcoin::bip32::{ChildNumber, Fingerprint, Xpub};
use miniscript::bitcoin::hashes::{hash160, ripemd160, sha256, Hash};
use miniscript::bitcoin::hex::DisplayHex;
use miniscript::bitcoin::psbt::{Psbt, PsbtSighashType};
use miniscript::bitcoin::secp256k1::{PublicKey, Secp256k1};
use miniscript::bitcoin::sighash::TapSighashType;
use miniscript::hash256;
use saffron_miniscript::analyze::{analyze, Analysis};
use saffron_miniscript::compile::{compile, CompileRequest, Context};
use saffron_miniscript::derive::{derive, DeriveRequest};
use saffron_miniscript::network::Network;
use saffron_miniscript::paths::{Branch, SignerGroup, SpendPath, UNSIGNABLE_WSH_PATH};
use saffron_miniscript::psbt::{finalize, update_psbt, FinalizeRequest};

const RECOVERY: &str = "or(99@pk(@0),1@and(pk(@1),older(10)))";
// BIP341's H point.
const UNSPENDABLE_POINT: &str =
    "0250929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0";
// Version, lock time, input and output counts, one 34-byte output script, segwit marker and flag.
const TRANSACTION_BASE_WEIGHT: u64 = 214;

fn recovery_wallet() -> (Analysis, TestKey, TestKey) {
    let primary = test_key(1);
    let recovery = test_key(2);
    let analysis = compiled(RECOVERY, &[&primary, &recovery], Context::Tr);

    (analysis, primary, recovery)
}

fn path(analysis: &Analysis, branch: impl Fn(&Branch) -> bool) -> SpendPath {
    analysis
        .paths
        .iter()
        .find(|path| branch(&path.branch))
        .unwrap()
        .clone()
}

fn estimate(path: &SpendPath) -> usize {
    (TRANSACTION_BASE_WEIGHT + path.input_weight).div_ceil(4) as usize
}

// The finalized size, which must never be above the path's estimate.
fn finalized_size(
    analysis: &Analysis,
    path: &SpendPath,
    signers: &[&TestKey],
) -> Result<usize, String> {
    let updated = update_psbt(&request(
        analysis,
        path,
        spending_psbt(analysis, path, 0, 3),
        0,
        3,
    ))
    .map_err(|error| error.0)?;
    let finalized = finalize(&without_secrets(request(
        analysis,
        path,
        signed(&updated, signers),
        0,
        3,
    )))
    .map_err(|error| error.0)?;

    assert!(
        finalized.virtual_size <= estimate(path),
        "{} > {}",
        finalized.virtual_size,
        estimate(path)
    );

    Ok(finalized.virtual_size)
}

// A spend whose signers all cost the same, so the estimate is also tight.
fn spend(analysis: &Analysis, path: &SpendPath, signers: &[&TestKey]) -> Result<usize, String> {
    let size = finalized_size(analysis, path, signers)?;

    assert!(
        estimate(path) - size <= 2,
        "estimate {} for {size}",
        estimate(path)
    );

    Ok(size)
}

fn refusal(descriptor: &str) -> String {
    analyze(descriptor, Network::Regtest).unwrap_err().0
}

#[test]
fn compiles_a_recovery_policy_to_a_key_path_and_a_timelocked_leaf() {
    let (analysis, primary, recovery) = recovery_wallet();

    assert!(analysis.descriptor.starts_with(&format!(
        "tr({}/<0;1>/*,and_v(v:pk({}/<0;1>/*),older(10)))#",
        primary.expression, recovery.expression
    )));
    assert_eq!(analysis.internal_key, Some(0));
    assert_eq!(
        analysis.wallet_policy.template,
        "tr(@0/**,and_v(v:pk(@1/**),older(10)))"
    );
    assert_eq!(
        analysis.wallet_policy.keys,
        vec![primary.expression.clone(), recovery.expression.clone()]
    );
    assert_eq!(analysis.paths.len(), 2);

    let key_path = path(&analysis, |branch| *branch == Branch::Key);

    assert_eq!(
        key_path.signers,
        vec![SignerGroup {
            threshold: 1,
            keys: vec![0]
        }]
    );
    assert_eq!(
        (key_path.sequence, key_path.lock_time, key_path.input_weight),
        (0xffff_fffd, 0, 230)
    );

    let leaf_path = path(&analysis, |branch| matches!(branch, Branch::Leaf { .. }));

    assert_eq!(
        leaf_path.signers,
        vec![SignerGroup {
            threshold: 1,
            keys: vec![1]
        }]
    );
    assert_eq!((leaf_path.older, leaf_path.sequence), (Some(10), 10));
}

#[test]
fn keeps_a_key_threshold_as_one_path() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let analysis = compiled(
        "thresh(2,pk(@0),pk(@1),pk(@2))",
        &[&keys[0], &keys[1], &keys[2]],
        Context::Wsh,
    );

    assert!(analysis.descriptor.starts_with("wsh(multi(2,"));
    assert_eq!(analysis.internal_key, None);
    assert_eq!(analysis.paths.len(), 1);
    assert_eq!(analysis.paths[0].branch, Branch::Script);
    assert_eq!(
        analysis.paths[0].signers,
        vec![SignerGroup {
            threshold: 2,
            keys: vec![0, 1, 2]
        }]
    );
}

#[test]
fn gives_a_decaying_multisig_an_unspendable_internal_key() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let analysis = compiled(
        "thresh(3,pk(@0),pk(@1),pk(@2),older(100))",
        &[&keys[0], &keys[1], &keys[2]],
        Context::Tr,
    );

    assert_eq!(analysis.internal_key, Some(0));
    assert!(analysis.keys[0].unspendable);
    assert!(analysis.paths.iter().all(|path| path.branch != Branch::Key));

    let mut shapes: Vec<(usize, Option<u32>)> = analysis
        .paths
        .iter()
        .map(|path| {
            (
                path.signers.iter().map(|group| group.threshold).sum(),
                path.older,
            )
        })
        .collect();

    shapes.sort();

    assert_eq!(shapes, vec![(2, Some(100)), (3, None)]);
}

#[test]
fn reads_its_own_wallet_policy_back() {
    let (analysis, primary, recovery) = recovery_wallet();
    let request = CompileRequest {
        text: analysis.wallet_policy.template.clone(),
        keys: vec![primary.expression.clone(), recovery.expression.clone()],
        context: Context::Tr,
        network: Network::Regtest,
    };

    assert_eq!(compile(&request).unwrap(), analysis.descriptor);
}

#[test]
fn derives_distinct_receive_and_change_addresses() {
    let (analysis, _, _) = recovery_wallet();
    let derived = |chain| {
        derive(&DeriveRequest {
            descriptor: analysis.descriptor.clone(),
            network: Network::Regtest,
            chain,
            indexes: vec![0, 1],
        })
        .unwrap()
    };
    let receive = derived(0);
    let change = derived(1);

    assert!(receive
        .iter()
        .chain(&change)
        .all(|script| script.address.starts_with("bcrt1p")));
    assert_ne!(receive[0].address, receive[1].address);
    assert_ne!(receive[0].address, change[0].address);
    assert_eq!(receive[1].index, 1);
}

// Each key steps to its chain and derives once, whatever the number of places the descriptor
// writes it; the addresses must be the ones rust-miniscript derives from the descriptor as written.
#[test]
fn derives_the_addresses_the_descriptor_describes() {
    let keys: Vec<TestKey> = (1..=4).map(test_key).collect();
    let wallets = [
        ("thresh(2,pk(@0),pk(@1),pk(@2))", Context::Wsh, 3),
        (RECOVERY, Context::Tr, 2),
        (
            "tr(@0/**,{and_v(v:pk(@1/**),pk(@2/**)),{and_v(v:pk(@1/**),pk(@3/**)),pk(@2/**)}})",
            Context::Tr,
            4,
        ),
        ("thresh(3,pk(@0),pk(@1),pk(@2),pk(@3))", Context::Tr, 4),
    ];

    for (text, context, key_count) in wallets {
        let used: Vec<&TestKey> = keys.iter().take(key_count).collect();
        let analysis = compiled(text, &used, context);
        let descriptor = miniscript::Descriptor::<miniscript::DescriptorPublicKey>::from_str(
            &analysis.descriptor,
        )
        .unwrap()
        .into_single_descriptors()
        .unwrap();
        let indexes = vec![0, 1, 7, 1 << 20, (1 << 31) - 1];

        for (chain, written) in descriptor.iter().enumerate() {
            let derived = derive(&DeriveRequest {
                descriptor: analysis.descriptor.clone(),
                network: Network::Regtest,
                chain,
                indexes: indexes.clone(),
            })
            .unwrap();

            for (script, index) in derived.iter().zip(&indexes) {
                let expected = written.at_derivation_index(*index).unwrap();

                assert_eq!(
                    script.address,
                    expected
                        .address(miniscript::bitcoin::Network::Regtest)
                        .unwrap()
                        .to_string()
                );
                assert_eq!(
                    script.script_pub_key,
                    expected.script_pubkey().to_hex_string()
                );
            }
        }
    }
}

#[test]
fn refuses_unsafe_or_unsupported_wallets() {
    let key = test_key(1);
    let other = test_key(2);
    let ranged = format!("{}/<0;1>/*", key.expression);
    let extended_key = key.expression.split(']').nth(1).unwrap();

    assert!(refusal(&format!("wsh(and_v(v:pk({ranged}),older(65536)))"))
        .contains("bits consensus ignores"));
    assert!(refusal(&format!("wsh(and_v(v:pk({ranged}),older(4194304)))")).contains("no delay"));
    assert!(
        refusal(&format!("wsh(and_v(v:pk({ranged}),after(2147483648)))"))
            .contains("19 January 2038")
    );
    assert_eq!(
        refusal(&format!("wsh(and_v(v:pk({ranged}),after(2208988800)))")),
        "after(2208988800) is past 19 January 2038, which other wallets can't read"
    );
    assert!(analyze(
        &format!("wsh(and_v(v:pk({ranged}),after(2147483647)))"),
        Network::Regtest
    )
    .is_ok());
    assert!(refusal(&format!("sh(wsh(pk({ranged})))")).contains("Only wsh() and tr()"));
    assert!(refusal(&format!("wsh(pk({extended_key}/<0;1>/*))")).contains("has no origin"));
    assert!(refusal(&format!(
        "wsh(pk([{}]{extended_key}/<0;1>/*))",
        &key.expression[1..9]
    ))
    .contains("origin has no path"));
    assert!(refusal(&format!("wsh(pk({}/0/*))", key.expression)).contains("/<0;1>/*"));
    assert!(refusal(&format!("tr({ranged},pk({ranged}))")).contains("internal key also appears"));
    assert!(refusal(&format!("tr({ranged})")).contains("at least one script leaf"));
    assert!(refusal(&format!(
        "wsh(multi(2,[aaaaaaaa/87'/1'/0']{extended_key}/<0;1>/*,[bbbbbbbb/87'/1'/0']{extended_key}/<0;1>/*))"
    ))
    .contains("appears twice"));
    let mut reencoded = Xpub::from_str(extended_key).unwrap();

    reencoded.depth = 1;
    reencoded.parent_fingerprint = Fingerprint::from([0xde, 0xad, 0xbe, 0xef]);
    reencoded.child_number = ChildNumber::Normal { index: 7 };

    assert!(refusal(&format!(
        "wsh(multi(2,{ranged},[deadbeef/87'/1'/1']{reencoded}/<0;1>/*,{}/<0;1>/*))",
        other.expression
    ))
    .contains("appears twice"));

    let mut deep = Xpub::from_str(extended_key).unwrap();

    deep.depth = 254;

    assert!(
        refusal(&format!("wsh(pk([aaaaaaaa/87'/1'/0']{deep}/<0;1>/*))"))
            .contains("BIP32's maximum depth")
    );

    deep.depth = 253;

    assert!(analyze(
        &format!("wsh(pk([aaaaaaaa/87'/1'/0']{deep}/<0;1>/*))"),
        Network::Regtest
    )
    .is_ok());

    let mut unspendable = deep;

    unspendable.depth = 254;

    unspendable.public_key = PublicKey::from_str(UNSPENDABLE_POINT).unwrap();

    assert!(refusal(&format!("tr({unspendable}/<0;1>/*,pk({ranged}))"))
        .contains("BIP32's maximum depth"));

    let mut negated = Xpub::from_str(extended_key).unwrap();

    negated.public_key = negated.public_key.negate(&Secp256k1::new());

    assert!(refusal(&format!(
        "wsh(multi(2,{ranged},[deadbeef/87'/1'/2']{negated}/<0;1>/*,{}/<0;1>/*))",
        other.expression
    ))
    .contains("appears twice"));
    assert!(
        refusal(&format!("tr({ranged},pkh({}/<0;1>/*))", other.expression))
            .contains("must use pk()")
    );
    // A key or a path of another network is refused in words that name no network.
    let other_path = refusal(&format!(
        "wsh(pk({}/<0;1>/*))",
        key.expression.replace("87'/1'", "87'/0'")
    ));

    assert!(other_path.ends_with("is for another network"));
    assert!(!refusal(&format!("wsh(or_d(pk({ranged}),older(10)))")).is_empty());

    let other_key = analyze(&format!("wsh(pk({ranged}))"), Network::Mainnet)
        .unwrap_err()
        .0;

    assert!(other_key.ends_with("is for another network"));
    assert!(!format!("{other_path} {other_key}").contains("regtest"));
    assert!(!format!("{other_path} {other_key}").contains("mainnet"));

    let unused = CompileRequest {
        text: "pk(@0)".to_string(),
        keys: vec![key.expression.clone(), other.expression.clone()],
        context: Context::Wsh,
        network: Network::Regtest,
    };

    assert_eq!(compile(&unused).unwrap_err().0, "@1 is not used");

    let lone_key = CompileRequest {
        text: "pk(@0)".to_string(),
        keys: vec![key.expression.clone()],
        context: Context::Tr,
        network: Network::Regtest,
    };

    assert!(compile(&lone_key)
        .unwrap_err()
        .0
        .contains("at least one script leaf"));
}

#[test]
fn reads_a_policy_or_miniscript_by_what_it_parses_as() {
    let keys = [test_key(1), test_key(2)];
    let request = |text: &str| CompileRequest {
        text: text.to_string(),
        keys: keys.iter().map(|key| key.expression.clone()).collect(),
        context: Context::Wsh,
        network: Network::Regtest,
    };
    let miniscript = compile(&request("and_v(v:pk(@0),pk(@1))")).unwrap();

    assert!(miniscript.starts_with("wsh(and_v(v:pk("), "{miniscript}");
    assert!(compile(&request("and(pk(@0),pk(@1))")).is_ok());
    assert!(compile(&request("and_v(pk(@0),pk(@1))"))
        .unwrap_err()
        .0
        .ends_with("cannot accept children of types B and B"));
    assert_eq!(
        compile(&request("or(pk(@0),pk(@1),older(10))"))
            .unwrap_err()
            .0,
        "or must have 2 children, but found 3"
    );
}

// A key goes into the text as written, so one that closes its fragment and opens another would add
// a leaf or a signer the wallet's maker never wrote.
#[test]
fn refuses_a_key_that_is_more_than_one_key() {
    let [primary, recovery, third] = [1, 2, 3].map(|seed| test_key(seed).expression);
    let refusal = |text: &str, key: String, context| {
        compile(&CompileRequest {
            text: text.to_string(),
            keys: vec![primary.clone(), key],
            context,
            network: Network::Regtest,
        })
        .unwrap_err()
        .0
    };
    let second_leaf = format!("{recovery}/<0;1>/*),pk({third}");
    let second_signer = format!("{recovery}/<0;1>/*,{third}");
    let with_a_path = format!("{recovery}/0");

    for (text, key, context) in [
        ("tr(@0,{pk(@1)})", &second_leaf, Context::Tr),
        ("wsh(multi(1,@0,@1))", &second_signer, Context::Wsh),
        ("or(pk(@0),pk(@1))", &second_leaf, Context::Tr),
    ] {
        assert_eq!(
            refusal(text, key.clone(), context),
            "multiple ']' in Descriptor Public Key",
            "{text}"
        );
        assert_eq!(
            refusal(text, with_a_path.clone(), context),
            format!("Key {with_a_path} must not have a path after it"),
            "{text}"
        );
    }
}

fn compile_refusal(text: &str) -> String {
    let keys: Vec<String> = (1..=3).map(|seed| test_key(seed).expression).collect();
    let used = (0..keys.len())
        .rev()
        .find(|slot| text.contains(&format!("@{slot}")))
        .map_or(0, |slot| slot + 1);

    compile(&CompileRequest {
        text: text.to_string(),
        keys: keys[..used].to_vec(),
        context: Context::Tr,
        network: Network::Regtest,
    })
    .unwrap_err()
    .0
}

// A position would count in the text the engine is handed, which a portal has rewritten from what
// its member typed.
#[test]
fn says_what_is_wrong_with_a_texts_brackets_and_not_where() {
    assert_eq!(compile_refusal("or(pk(@0),pk(@1)"), "`(` not closed");
    assert_eq!(
        compile_refusal("or(pk(@0),pk(@1)))"),
        "trailing data `)...`"
    );
    assert_eq!(
        compile_refusal("or(pk(@0);pk(@1))"),
        "invalid character `;`; expected comma or close-paren"
    );
    assert_eq!(compile_refusal("or(pk(@0),pk(@1)}"), "`(` closed by `}`");
    assert_eq!(
        compile_refusal("and(pk(@0),older{5})"),
        "illegal `{` (Taproot branches not allowed here)"
    );
    assert_eq!(
        compile_refusal("or(pk(@0),pk(@1)\u{e9})"),
        "invalid character '\u{e9}'"
    );
    assert_eq!(
        compile_refusal("or(pk(@0),\u{200b}pk(@1))"),
        "invalid character '\\u{200b}'"
    );
    assert_eq!(
        analyze("tr(xpub)x)", Network::Regtest).unwrap_err().0,
        "trailing data `x...`"
    );
}

#[test]
fn names_the_fragment_an_unknown_word_is_in() {
    assert_eq!(
        compile_refusal("tresh(2,pk(@0),pk(@1))"),
        "unrecognized name '2' in tresh()"
    );
    assert_eq!(
        compile_refusal("mutli_a(2,@0,@1)"),
        "unrecognized name '@1' in mutli_a()"
    );
    assert_eq!(
        compile_refusal("tr(@0/**,sortedmulti_a(2,@1/**,@2/**))"),
        "unrecognized name '@2' in sortedmulti_a()"
    );
    assert_eq!(
        compile_refusal("and(pk(@0),oldr(10))"),
        "unrecognized name 'oldr'"
    );
}

#[test]
fn names_the_misspelt_fragment_when_its_word_is_written_again() {
    assert_eq!(
        compile_refusal("thersh(2,pk(@0),and(pk(@1),older(2)))"),
        "unrecognized name '2' in thersh()"
    );
    assert_eq!(
        compile_refusal("or(thersh(2,pk(@0),pk(@1)),thresh(2,pk(@2),older(9)))"),
        "unrecognized name '2' in thersh()"
    );
    assert_eq!(
        compile_refusal("thersh(2,pk(@0),s:pk(@1),sln:older(2))"),
        "unrecognized name '2' in thersh()"
    );
    assert_eq!(
        compile_refusal("and_v(v:mutli_a(2,@0,@1),multi_a(1,@1,@2))"),
        "unrecognized name '@1' in mutli_a()"
    );
    assert_eq!(
        compile_refusal("tr(@0/**,{pk(@1/**),})"),
        "unrecognized name '' in {}"
    );
    assert_eq!(
        compile_refusal("tr(@0/**,and_v(v:mutli_a(1,@0/**,@1/**),pk(@2/**)))"),
        "unrecognized name '@1' in mutli_a()"
    );
}

// A miniscript has no weights, so its parser reads 1@thresh as a name it doesn't know and looks
// its count up, where a policy's parser reads a thresh and takes the count as written.
#[test]
fn reads_a_weighted_name_as_the_texts_language_does() {
    assert_eq!(
        compile_refusal("wsh(or(99@pk(@0/**),1@thresh(2,pk(@1/**),pk(@2/**))))"),
        "unrecognized name '2' in 1@thresh()"
    );
    assert_eq!(
        compile_refusal("or(99@pk(@0),1@multi_a(2,@1,@2))"),
        "unrecognized name '@2' in 1@multi_a()"
    );
    assert_eq!(
        compile_refusal("or(99@pk(@0),1@tresh(2,pk(@1),pk(@2)))"),
        "unrecognized name '2' in tresh()"
    );
    assert_eq!(compile_refusal("@0"), "unrecognized name '@0'");
}

#[test]
fn names_the_name_that_holds_a_separator_twice() {
    assert_eq!(
        compile_refusal(
            "and_v(v:pk(@0),or_i(and_v(v:c:pk_h(@1),older(2)),and_v(v:pk(@2),after(2))))"
        ),
        "separator ':' occurred multiple times in 'v:c:pk_h'"
    );
}

// Only the outermost wsh holds a script: a name inside another is its only argument, which the
// parser takes as written.
#[test]
fn places_an_unknown_name_under_a_descriptors_name_where_the_parser_stops() {
    assert_eq!(
        compile_refusal("and(pk(@0),wsh(wsh))"),
        "unrecognized name 'wsh'"
    );
    assert_eq!(
        compile_refusal("wsh(@0/**)"),
        "unrecognized name '@0' in wsh()"
    );
    assert_eq!(
        compile_refusal("v:tr(@0,pk(@1))"),
        "unrecognized name '@0' in tr()"
    );
}

#[test]
fn names_the_fragment_a_weighted_part_is_in() {
    assert_eq!(
        compile_refusal("ro(1@pk(@0),2@pk(@1))"),
        "unrecognized name '2@pk' in ro()"
    );
    assert_eq!(
        compile_refusal("or(2@ro(1@pk(@0),1@pk(@1)),1@pk(@2))"),
        "unrecognized name '1@pk' in ro()"
    );
    assert_eq!(
        compile_refusal("and(1@pk(@0),pk(@1))"),
        "unrecognized name '1@pk' in and()"
    );
}

#[test]
fn refuses_a_date_past_2038_before_the_parser_reads_it() {
    assert_eq!(
        compile_refusal("and(pk(@0),after(2208988800))"),
        "after(2208988800) is past 19 January 2038, which other wallets can't read"
    );
    assert_eq!(
        compile_refusal("and(pk(@0),after(99999999999999999999))"),
        "after(99999999999999999999) is past 19 January 2038, which other wallets can't read"
    );
    assert_eq!(
        compile_refusal("and(pk(@0),thereafter(99999999999))"),
        "unrecognized name 'thereafter'"
    );
}

// rust-miniscript 12.3.8's Taproot compiler stopped on these ("Key should have existed in the
// BTreeMap!"), and its wsh compiler took them.
#[test]
fn compiles_a_taproot_policy_that_holds_trivial() {
    let keys: Vec<TestKey> = (1..=2).map(test_key).collect();
    let compiled_template = |policy: &str| {
        let slots: Vec<String> = keys.iter().map(|key| key.expression.clone()).collect();
        let descriptor = compile(&CompileRequest {
            text: policy.to_string(),
            keys: slots.clone(),
            context: Context::Tr,
            network: Network::Regtest,
        })
        .unwrap();

        analyze(&descriptor, Network::Regtest).unwrap();

        with_keys_as_slots(&descriptor, &slots)
    };

    assert_eq!(
        compiled_template("or(pk(@0),and(pk(@1),TRIVIAL))"),
        "tr(@0,tv:pk(@1))"
    );
    assert_eq!(
        compiled_template("thresh(2,pk(@0),pk(@1),TRIVIAL)"),
        "tr(@U,thresh(2,pk(@0),s:pk(@1),sl:1))"
    );
}

#[test]
fn refuses_a_weight_of_zero() {
    assert_eq!(
        compile_refusal("or(0@pk(@0),1@pk(@1))"),
        "fragment probability may not be 0"
    );
    assert_eq!(
        compile_refusal("or(0@pk(@0),0@pk(@1))"),
        "fragment probability may not be 0"
    );
}

// What a wallet's addresses and the spend paths its proposals name follow from. A portal compiles
// a wallet from its policy each time it opens, and a proposal names its path whole, so each policy
// here must compile to the descriptor and the paths rust-miniscript 12.3.8 gave it, which the
// vectors record: the descriptor with each key as its @ and the unspendable key as @U, each path's
// weight, and the SHA-256 of the paths as the engine writes them.
#[test]
fn compiles_each_policy_to_the_wallet_it_always_made() {
    let keys: Vec<TestKey> = (1..=20).map(test_key).collect();

    for line in include_str!("vectors/compiled-by-12.3.8.tsv").lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        let [context, rotation, policy, template, weights, paths_digest] = fields[..] else {
            panic!("{line}");
        };
        let rotation: usize = rotation.parse().unwrap();
        let used = (0..keys.len())
            .rev()
            .find(|slot| policy.contains(&format!("@{slot}")))
            .map_or(0, |slot| slot + 1);
        let slots: Vec<String> = (0..used)
            .map(|slot| keys[(slot + rotation) % keys.len()].expression.clone())
            .collect();
        let descriptor = compile(&CompileRequest {
            text: policy.to_string(),
            keys: slots.clone(),
            context: if context == "Tr" {
                Context::Tr
            } else {
                Context::Wsh
            },
            network: Network::Regtest,
        })
        .unwrap();
        let analysis = analyze(&descriptor, Network::Regtest).unwrap();
        let path_weights: Vec<String> = analysis
            .paths
            .iter()
            .map(|path| path.input_weight.to_string())
            .collect();

        let paths = serde_json::to_string(&analysis.paths).unwrap();

        assert_eq!(with_keys_as_slots(&descriptor, &slots), template, "{line}");
        assert_eq!(path_weights.join(","), weights, "{line}");
        assert_eq!(
            sha256::Hash::hash(paths.as_bytes()).to_string(),
            paths_digest,
            "{line}\n{paths}"
        );
    }
}

fn with_keys_as_slots(descriptor: &str, slots: &[String]) -> String {
    let mut template = descriptor.split_once('#').unwrap().0.to_string();

    for (slot, key) in slots.iter().enumerate() {
        template = template.replace(&format!("{key}/<0;1>/*"), &format!("@{slot}"));
    }

    match template.strip_prefix("tr(tpub") {
        Some(rest) => format!("tr(@U{}", &rest[rest.find(',').unwrap()..]),
        None => template,
    }
}

#[test]
fn spends_along_the_key_path() {
    let (analysis, primary, _) = recovery_wallet();

    assert!(spend(
        &analysis,
        &path(&analysis, |branch| *branch == Branch::Key),
        &[&primary]
    )
    .is_ok());
}

#[test]
fn spends_along_the_recovery_leaf_with_its_timelock() {
    let (analysis, primary, recovery) = recovery_wallet();
    let leaf_path = path(&analysis, |branch| matches!(branch, Branch::Leaf { .. }));

    assert!(spend(&analysis, &leaf_path, &[&recovery]).is_ok());
    assert!(spend(&analysis, &leaf_path, &[&primary]).is_err());
}

#[test]
fn spends_two_of_three_and_refuses_one() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let analysis = compiled(
        "thresh(2,pk(@0),pk(@1),pk(@2))",
        &[&keys[0], &keys[1], &keys[2]],
        Context::Wsh,
    );
    let script_path = analysis.paths[0].clone();

    assert!(spend(&analysis, &script_path, &[&keys[0], &keys[2]]).is_ok());
    assert!(spend(&analysis, &script_path, &[&keys[1]]).is_err());
}

#[test]
fn spends_a_taproot_threshold_leaf() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let analysis = compiled(
        "thresh(2,pk(@0),pk(@1),pk(@2))",
        &[&keys[0], &keys[1], &keys[2]],
        Context::Tr,
    );
    let leaf_path = analysis.paths[0].clone();
    let signers: Vec<&TestKey> = leaf_path
        .signers
        .iter()
        .flat_map(|group| group.keys.iter().take(group.threshold))
        .map(|index| &keys[*index - 1])
        .collect();

    assert!(analysis.keys[0].unspendable);
    assert!(matches!(leaf_path.branch, Branch::Leaf { .. }));
    assert!(spend(&analysis, &leaf_path, &signers).is_ok());
}

#[test]
fn spends_an_absolute_timelock_with_the_lock_time_set() {
    let primary = test_key(1);
    let heir = test_key(2);
    let analysis = compiled(
        "or(99@pk(@0),1@and(pk(@1),after(1000)))",
        &[&primary, &heir],
        Context::Tr,
    );
    let leaf_path = path(&analysis, |branch| matches!(branch, Branch::Leaf { .. }));

    assert_eq!(
        (leaf_path.after, leaf_path.lock_time, leaf_path.sequence),
        (Some(1000), 1000, 0xffff_fffd)
    );
    assert!(spend(&analysis, &leaf_path, &[&heir]).is_ok());
}

#[test]
fn spends_time_based_locks_with_the_sequence_and_lock_time_set() {
    let primary = test_key(1);
    let heir = test_key(2);
    // 4,194,474 is the time flag plus 170 units of 512 seconds, about a day.
    let relative = compiled(
        "or(99@pk(@0),1@and(pk(@1),older(4194474)))",
        &[&primary, &heir],
        Context::Tr,
    );
    let relative_path = path(&relative, |branch| matches!(branch, Branch::Leaf { .. }));
    let absolute = compiled(
        "or(99@pk(@0),1@and(pk(@1),after(1800000000)))",
        &[&primary, &heir],
        Context::Wsh,
    );
    let absolute_path = absolute
        .paths
        .iter()
        .find(|path| path.after.is_some())
        .unwrap()
        .clone();

    assert_eq!(
        (
            relative_path.older,
            relative_path.sequence,
            relative_path.lock_time
        ),
        (Some(4_194_474), 4_194_474, 0)
    );
    assert!(spend(&relative, &relative_path, &[&heir]).is_ok());
    assert_eq!(
        (
            absolute_path.after,
            absolute_path.lock_time,
            absolute_path.sequence
        ),
        (Some(1_800_000_000), 1_800_000_000, 0xffff_fffd)
    );
    assert!(spend(&absolute, &absolute_path, &[&heir]).is_ok());
}

#[test]
fn keeps_paths_whose_locks_count_in_different_units() {
    let primary = test_key(1);
    let heir = test_key(2);
    // A path waiting a day of time doesn't cover one waiting 10 blocks, or the other way round.
    let analysis = compiled(
        "tr(@0/**,{and_v(v:pk(@1/**),older(10)),and_v(v:pk(@1/**),older(4194474))})",
        &[&primary, &heir],
        Context::Tr,
    );
    let mut locks: Vec<Option<u32>> = analysis.paths.iter().map(|path| path.older).collect();

    locks.sort();
    assert_eq!(locks, vec![None, Some(10), Some(4_194_474)]);
}

#[test]
fn lists_hash_locks_on_their_paths() {
    let key = test_key(1);
    let digest = "6c60f404f8167a38fc70eaf8aa17ac351023bef86bcb9d1086a19afe95bd5333";
    let analysis = compiled(
        &format!("and(pk(@0),sha256({digest}))"),
        &[&key],
        Context::Wsh,
    );

    assert_eq!(analysis.paths.len(), 1);
    assert_eq!(analysis.paths[0].hashes.len(), 1);
    assert_eq!(analysis.paths[0].hashes[0].digest, digest);
}

#[test]
fn refuses_a_transaction_that_does_not_match_the_path() {
    let (analysis, _, _) = recovery_wallet();
    let key_path = path(&analysis, |branch| *branch == Branch::Key);
    let leaf_path = path(&analysis, |branch| matches!(branch, Branch::Leaf { .. }));
    let key_path_psbt = spending_psbt(&analysis, &key_path, 0, 3);

    assert!(
        update_psbt(&request(&analysis, &leaf_path, key_path_psbt.clone(), 0, 3))
            .unwrap_err()
            .0
            .contains("sequence")
    );
    assert!(
        update_psbt(&request(&analysis, &key_path, key_path_psbt.clone(), 0, 4))
            .unwrap_err()
            .0
            .contains("not at this wallet's address")
    );

    let mut changed = key_path.clone();

    changed.input_weight -= 1;

    assert!(
        update_psbt(&request(&analysis, &changed, key_path_psbt, 0, 3))
            .unwrap_err()
            .0
            .contains("not one of this wallet's paths")
    );
}

#[test]
fn prices_a_path_for_its_dearest_signers() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let analysis = compiled("or(9@pk(@0),1@pk(@1))", &[&keys[0], &keys[1]], Context::Wsh);
    let script_path = analysis.paths[0].clone();

    let cheap = finalized_size(&analysis, &script_path, &[&keys[0]]).unwrap();
    let dear = finalized_size(&analysis, &script_path, &[&keys[1]]).unwrap();

    assert!(analysis.descriptor.starts_with("wsh(t:or_c(pk("));
    assert!(cheap < dear);
    assert!(estimate(&script_path) - dear <= 2);

    let one_of_three = compiled(
        "or(pk(@0),or(pk(@1),pk(@2)))",
        &[&keys[0], &keys[1], &keys[2]],
        Context::Wsh,
    );

    for signer in &keys {
        assert!(finalized_size(&one_of_three, &one_of_three.paths[0], &[signer]).is_ok());
    }
}

#[test]
fn finalizes_along_the_path_even_when_the_psbt_is_already_final() {
    let primary = test_key(1);
    let first = test_key(2);
    let second = test_key(3);
    let analysis = compiled(
        "tr(@0/**,{pk(@1/**),pk(@2/**)})",
        &[&primary, &first, &second],
        Context::Tr,
    );
    let key_path = path(&analysis, |branch| *branch == Branch::Key);
    let leaf_path = path(&analysis, |branch| {
        matches!(branch, Branch::Leaf { leaf: 0, .. })
    });
    let finalized_key_spend = {
        let updated = update_psbt(&request(
            &analysis,
            &key_path,
            spending_psbt(&analysis, &key_path, 0, 3),
            0,
            3,
        ))
        .unwrap();
        let mut psbt = Psbt::from_str(&signed(&updated, &[&primary])).unwrap();
        let witness = psbt.inputs[0].tap_key_sig.unwrap().to_vec();

        psbt.inputs[0].final_script_witness =
            Some(miniscript::bitcoin::Witness::from_slice(&[witness]));
        psbt.to_string()
    };

    assert!(finalize(&without_secrets(request(
        &analysis,
        &leaf_path,
        finalized_key_spend,
        0,
        3
    )))
    .is_err());
}

#[test]
fn refuses_taproot_signatures_without_sighash_default() {
    let (analysis, primary, _) = recovery_wallet();
    let key_path = path(&analysis, |branch| *branch == Branch::Key);
    let updated = update_psbt(&request(
        &analysis,
        &key_path,
        spending_psbt(&analysis, &key_path, 0, 3),
        0,
        3,
    ))
    .unwrap();
    let mut psbt = Psbt::from_str(&updated).unwrap();

    psbt.inputs[0].sighash_type = Some(PsbtSighashType::from(TapSighashType::All));

    assert!(finalize(&without_secrets(request(
        &analysis,
        &key_path,
        signed(&psbt.to_string(), &[&primary]),
        0,
        3
    )))
    .unwrap_err()
    .0
    .contains("SIGHASH_DEFAULT"));
}

#[test]
fn prices_thresholds_of_single_keys_once_and_stays_fast() {
    let keys: Vec<TestKey> = (1..=10).map(test_key).collect();
    let ranged: Vec<String> = keys
        .iter()
        .map(|key| format!("{}/<0;1>/*", key.expression))
        .collect();
    let threshold = |count: usize, order: &[usize]| {
        let children: Vec<String> = order
            .iter()
            .enumerate()
            .map(|(position, index)| {
                let wrapper = if position == 0 { "" } else { "s:" };

                format!("{wrapper}pk({})", ranged[*index])
            })
            .collect();

        format!("thresh({count},{})", children.join(","))
    };
    let all: Vec<usize> = (1..10).collect();
    let reversed: Vec<usize> = (1..10).rev().collect();
    let started = std::time::Instant::now();
    let analysis = analyze(
        &format!(
            "tr({},{{{{{},{}}},{{{},{}}}}})",
            ranged[0],
            threshold(5, &all),
            threshold(4, &reversed),
            threshold(6, &all),
            threshold(3, &reversed)
        ),
        Network::Regtest,
    )
    .unwrap();

    assert!(started.elapsed().as_secs() < 10, "{:?}", started.elapsed());
    assert_eq!(analysis.paths.len(), 5);

    let decaying = analyze(
        &format!(
            "wsh(thresh(3,pk({}),s:pk({}),s:pk({}),sln:older(10)))",
            ranged[0], ranged[1], ranged[2]
        ),
        Network::Regtest,
    )
    .unwrap();
    let immediate = path(&decaying, |_| true);
    let later = decaying
        .paths
        .iter()
        .find(|path| path.older == Some(10))
        .unwrap();

    assert_eq!(decaying.paths.len(), 2);
    assert!(immediate.older.is_none());
    assert!(spend(&decaying, &immediate, &[&keys[1], &keys[2], &keys[0]]).is_ok());
    assert!(spend(&decaying, later, &[&keys[0], &keys[2]]).is_ok());
}

// Every way to pick exactly each group's threshold of signers along a path.
fn signer_sets<'a>(
    analysis: &Analysis,
    path: &SpendPath,
    keys: &'a [TestKey],
) -> Vec<Vec<&'a TestKey>> {
    fn choose(items: &[usize], count: usize) -> Vec<Vec<usize>> {
        if count == 0 {
            return vec![vec![]];
        }

        let Some((first, rest)) = items.split_first() else {
            return vec![];
        };
        let mut picks: Vec<Vec<usize>> = choose(rest, count - 1)
            .into_iter()
            .map(|pick| [*first].into_iter().chain(pick).collect())
            .collect();

        picks.extend(choose(rest, count));

        picks
    }

    let mut sets: Vec<Vec<usize>> = vec![vec![]];

    for group in &path.signers {
        sets = sets
            .iter()
            .flat_map(|set| {
                choose(&group.keys, group.threshold)
                    .into_iter()
                    .map(move |pick| set.iter().copied().chain(pick).collect())
            })
            .collect();
    }

    sets.iter()
        .map(|set| {
            set.iter()
                .map(|index| {
                    keys.iter()
                        .find(|key| key.expression == analysis.keys[*index].expression)
                        .unwrap()
                })
                .collect()
        })
        .collect()
}

fn assert_every_signer_set_fits(analysis: &Analysis, keys: &[TestKey]) {
    for path in &analysis.paths {
        for signers in signer_sets(analysis, path, keys) {
            assert!(finalized_size(analysis, path, &signers).is_ok());
        }
    }
}

#[test]
fn prices_every_set_of_signers_rather_than_the_planners_cheapest_split() {
    let keys: Vec<TestKey> = (1..=5).map(test_key).collect();
    let analysis = compiled(
        "thresh(2,pk(@0),or(9@older(1000),1@thresh(1,pk(@1),pk(@2),pk(@3))),pk(@4))",
        &keys.iter().collect::<Vec<_>>(),
        Context::Wsh,
    );

    assert!(analysis.descriptor.contains("or_i("));
    assert_every_signer_set_fits(&analysis, &keys);
}

#[test]
fn keeps_a_path_the_cheaper_path_cannot_stand_in_for() {
    let keys: Vec<TestKey> = (1..=5).map(test_key).collect();
    let all: Vec<&TestKey> = keys.iter().collect();

    for context in [Context::Wsh, Context::Tr] {
        let delayed = compiled(
            "thresh(2,pk(@0),pk(@1),and(pk(@2),older(1000)))",
            &all[..3],
            context,
        );
        let later = delayed
            .paths
            .iter()
            .find(|path| path.older == Some(1000))
            .expect("the path with the delayed key");

        assert!(finalized_size(&delayed, later, &[&keys[0], &keys[2]]).is_ok());
        assert_every_signer_set_fits(&delayed, &keys);

        let nested = compiled(
            "thresh(2,pk(@0),pk(@1),thresh(2,pk(@2),pk(@3),pk(@4)))",
            &all,
            context,
        );

        assert!(nested.paths.iter().any(|path| path
            .signers
            .iter()
            .map(|group| group.threshold)
            .sum::<usize>()
            == 3));
        assert_every_signer_set_fits(&nested, &keys);
    }
}

#[test]
fn compiles_a_twenty_key_taproot_threshold() {
    let keys: Vec<TestKey> = (1..=20).map(test_key).collect();
    let policy = format!(
        "thresh(11,{})",
        (0..20)
            .map(|index| format!("pk(@{index})"))
            .collect::<Vec<_>>()
            .join(",")
    );
    let analysis = compiled(&policy, &keys.iter().collect::<Vec<_>>(), Context::Tr);

    assert!(analysis.keys[0].unspendable);
    assert_eq!(analysis.keys.len(), 21);
}

#[test]
fn prices_a_key_the_same_whatever_origin_it_claims() {
    let primary = test_key(1);
    let recovery = test_key(2);
    let fingerprint = &primary.expression[1..9];
    let recovery_key = recovery.expression.split(']').nth(1).unwrap();
    let wallet = |recovery_expression: &str| {
        analyze(
            &format!(
                "wsh(or_d(pk({}/<0;1>/*),and_v(v:pkh({recovery_expression}/<0;1>/*),older(10))))",
                primary.expression
            ),
            Network::Regtest,
        )
        .unwrap()
    };
    let weights = |analysis: Analysis| {
        analysis
            .paths
            .iter()
            .map(|path| path.input_weight)
            .collect::<Vec<_>>()
    };

    assert_eq!(
        weights(wallet(&format!(
            "[{fingerprint}/87'/1'/0'/0]{recovery_key}"
        ))),
        weights(wallet(&recovery.expression))
    );
}

#[test]
fn compiles_taproot_ors_with_pk_rather_than_pkh() {
    let keys: Vec<TestKey> = (1..=4).map(test_key).collect();
    let analysis = compiled(
        "and(pk(@0),or(pk(@1),or(pk(@2),pk(@3))))",
        &keys.iter().collect::<Vec<_>>(),
        Context::Tr,
    );

    assert!(!analysis.descriptor.contains("pkh("));
    assert_every_signer_set_fits(&analysis, &keys);
}

#[test]
fn refuses_to_finalize_with_preimages_the_path_does_not_list() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let preimages: Vec<Vec<u8>> = (1..=3).map(|byte| vec![byte; 32]).collect();
    let digests: Vec<sha256::Hash> = preimages
        .iter()
        .map(|preimage| sha256::Hash::hash(preimage))
        .collect();
    let analysis = compiled(
        &format!(
            "tr(@0/**,and_v(v:pk(@1/**),or_d(pk(@2/**),and_v(v:sha256({}),and_v(v:sha256({}),sha256({}))))))",
            digests[0], digests[1], digests[2]
        ),
        &[&keys[0], &keys[1], &keys[2]],
        Context::Tr,
    );
    let signers = path(&analysis, |branch| matches!(branch, Branch::Leaf { .. }));

    assert!(signers.hashes.is_empty());
    assert!(!analysis.signable_paths.contains(
        &analysis
            .paths
            .iter()
            .position(|path| *path == signers)
            .unwrap()
    ));

    let updated = update_psbt(&request(
        &analysis,
        &signers,
        spending_psbt(&analysis, &signers, 0, 3),
        0,
        3,
    ))
    .unwrap();
    let mut psbt = Psbt::from_str(&signed(&updated, &[&keys[1], &keys[2]])).unwrap();

    for (digest, preimage) in digests.iter().zip(&preimages) {
        psbt.inputs[0]
            .sha256_preimages
            .insert(*digest, preimage.clone());
    }

    // Without them the satisfier won't take B's signature, which the hash branch could replace.
    assert!(finalize(&without_secrets(request(
        &analysis,
        &signers,
        psbt.to_string(),
        0,
        3
    )))
    .is_err());
}

fn with_secrets(
    base: saffron_miniscript::psbt::PsbtRequest,
    secrets: &[[u8; 32]],
) -> FinalizeRequest {
    FinalizeRequest {
        base,
        preimages: secrets
            .iter()
            .map(|secret| secret.to_lower_hex_string())
            .collect(),
    }
}

#[test]
fn spends_a_hash_lock_of_each_kind_with_its_secret() {
    let key = test_key(1);
    let secret = [7; 32];
    let locks = [
        ("sha256", sha256::Hash::hash(&secret).to_string()),
        ("hash256", hash256::Hash::hash(&secret).to_string()),
        ("ripemd160", ripemd160::Hash::hash(&secret).to_string()),
        ("hash160", hash160::Hash::hash(&secret).to_string()),
    ];

    for (fragment, digest) in locks {
        for context in [Context::Wsh, Context::Tr] {
            let analysis = compiled(
                &format!("and(pk(@0),{fragment}({digest}))"),
                &[&key],
                context,
            );
            let lock = path(&analysis, |_| true);

            assert_eq!(analysis.signable_paths, vec![0]);

            let updated = update_psbt(&request(
                &analysis,
                &lock,
                spending_psbt(&analysis, &lock, 0, 3),
                0,
                3,
            ))
            .unwrap();
            let base = request(&analysis, &lock, signed(&updated, &[&key]), 0, 3);
            let finalized = finalize(&with_secrets(base.clone(), &[secret])).unwrap();

            assert!(finalized.virtual_size <= estimate(&lock));
            assert_eq!(
                finalize(&without_secrets(base.clone())).unwrap_err().0,
                format!("This spend needs the secret for {fragment}({digest})")
            );
            assert!(finalize(&with_secrets(base.clone(), &[secret, [8; 32]]))
                .unwrap_err()
                .0
                .contains("doesn't match"));
            assert!(finalize(&FinalizeRequest {
                base,
                preimages: vec!["ab".repeat(31)],
            })
            .unwrap_err()
            .0
            .contains("32 bytes"));
        }
    }
}

#[test]
fn ignores_a_secret_the_psbt_carries() {
    let key = test_key(1);
    let secret = [7; 32];
    let digest = sha256::Hash::hash(&secret);
    let analysis = compiled(
        &format!("and(pk(@0),sha256({digest}))"),
        &[&key],
        Context::Wsh,
    );
    let lock = path(&analysis, |_| true);
    let updated = update_psbt(&request(
        &analysis,
        &lock,
        spending_psbt(&analysis, &lock, 0, 3),
        0,
        3,
    ))
    .unwrap();
    let mut psbt = Psbt::from_str(&signed(&updated, &[&key])).unwrap();

    psbt.inputs[0]
        .sha256_preimages
        .insert(digest, secret.to_vec());

    assert!(finalize(&without_secrets(request(
        &analysis,
        &lock,
        psbt.to_string(),
        0,
        3
    )))
    .is_err());
}

// Beside a hash-only alternative, rust-miniscript won't take C's signature, which whoever learns
// the secret could swap out, so only the key path and the secret's path can be signed.
#[test]
fn signs_only_paths_the_satisfier_completes() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let digest = sha256::Hash::hash(&[7; 32]);
    let analysis = compiled(
        &format!("tr(@0/**,and_v(v:pk(@1/**),or_d(pk(@2/**),sha256({digest}))))"),
        &[&keys[0], &keys[1], &keys[2]],
        Context::Tr,
    );
    let hash_path = analysis
        .paths
        .iter()
        .position(|path| !path.hashes.is_empty())
        .unwrap();

    assert_eq!(analysis.paths.len(), 3);
    assert_eq!(analysis.paths[0].branch, Branch::Key);
    assert_eq!(analysis.signable_paths, vec![0, hash_path]);

    let lock = analysis.paths[hash_path].clone();
    let updated = update_psbt(&request(
        &analysis,
        &lock,
        spending_psbt(&analysis, &lock, 0, 3),
        0,
        3,
    ))
    .unwrap();
    let base = request(&analysis, &lock, signed(&updated, &[&keys[1]]), 0, 3);

    assert!(
        finalize(&with_secrets(base, &[[7; 32]]))
            .unwrap()
            .virtual_size
            <= estimate(&lock)
    );
}

// rust-miniscript's wsh planner can't price a path beside an alternative that a secret completes
// with fewer signatures, so such a wsh wallet is refused with what to do instead. tr() takes each.
#[test]
fn refuses_a_wsh_path_a_hash_lock_beside_it_could_sign_for() {
    let keys = [test_key(1), test_key(2), test_key(3)];
    let digest = sha256::Hash::hash(&[7; 32]);
    let texts = [
        format!("and_v(v:pk(@0),or_d(pk(@1),sha256({digest})))"),
        format!("thresh(2,pk(@0),pk(@1),pk(@2),sha256({digest}))"),
        format!("and(pk(@0),or(pk(@1),sha256({digest})))"),
    ];

    for text in texts {
        let used = if text.contains("@2") { 3 } else { 2 };
        let request = |context| CompileRequest {
            text: text.clone(),
            keys: keys[..used]
                .iter()
                .map(|key| key.expression.clone())
                .collect(),
            context,
            network: Network::Regtest,
        };
        let wsh = compile(&request(Context::Wsh)).unwrap();

        assert_eq!(
            analyze(&wsh, Network::Regtest).unwrap_err().0,
            UNSIGNABLE_WSH_PATH,
            "{text}"
        );
        assert!(
            analyze(&compile(&request(Context::Tr)).unwrap(), Network::Regtest).is_ok(),
            "{text}"
        );
    }
}
