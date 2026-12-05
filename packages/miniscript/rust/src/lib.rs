pub mod analyze;
pub mod cache;
pub mod compile;
pub mod derive;
pub mod error;
pub mod keys;
pub mod layout;
pub mod network;
pub mod paths;
pub mod psbt;
pub mod secrets;
pub mod signatures;
pub mod timelocks;
pub mod trial;
pub mod wallet_policy;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

use crate::error::{Error, Result};
use crate::network::Network;

#[derive(Deserialize)]
struct AnalyzeRequest {
    descriptor: String,
    network: Network,
}

#[wasm_bindgen(js_name = analyze)]
pub fn analyze_json(json: &str) -> std::result::Result<String, JsError> {
    respond(
        request::<AnalyzeRequest>(json)
            .and_then(|request| analyze::analyze(&request.descriptor, request.network)),
    )
}

#[wasm_bindgen(js_name = compile)]
pub fn compile_json(json: &str) -> std::result::Result<String, JsError> {
    respond(
        request::<compile::CompileRequest>(json).and_then(|request| {
            analyze::analyze_descriptor(compile::compile_descriptor(&request)?, request.network)
        }),
    )
}

#[wasm_bindgen(js_name = derive)]
pub fn derive_json(json: &str) -> std::result::Result<String, JsError> {
    respond(request::<derive::DeriveRequest>(json).and_then(|request| derive::derive(&request)))
}

#[wasm_bindgen(js_name = updatePsbt)]
pub fn update_psbt_json(json: &str) -> std::result::Result<String, JsError> {
    respond(request::<psbt::PsbtRequest>(json).and_then(|request| psbt::update_psbt(&request)))
}

#[wasm_bindgen(js_name = collectSignatures)]
pub fn collect_signatures_json(json: &str) -> std::result::Result<String, JsError> {
    respond(
        request::<signatures::CollectRequest>(json)
            .and_then(|request| signatures::collect_signatures(&request)),
    )
}

#[wasm_bindgen(js_name = signingHashes)]
pub fn signing_hashes_json(json: &str) -> std::result::Result<String, JsError> {
    respond(
        request::<psbt::PsbtRequest>(json).and_then(|request| signatures::signing_hashes(&request)),
    )
}

#[derive(Deserialize)]
struct SecretsRequest {
    path: paths::SpendPath,
    preimages: Vec<String>,
}

// Lets a spend refuse a wrong secret before anyone signs, with finalize's own message.
#[wasm_bindgen(js_name = checkSecrets)]
pub fn check_secrets_json(json: &str) -> std::result::Result<String, JsError> {
    respond(request::<SecretsRequest>(json).and_then(|request| {
        secrets::path_secrets(&request.path, &request.preimages)?;

        Ok(())
    }))
}

#[wasm_bindgen(js_name = finalize)]
pub fn finalize_json(json: &str) -> std::result::Result<String, JsError> {
    respond(request::<psbt::FinalizeRequest>(json).and_then(|request| psbt::finalize(&request)))
}

fn request<Request: DeserializeOwned>(json: &str) -> Result<Request> {
    serde_json::from_str(json)
        .map_err(|error| Error::new(format!("Malformed engine request: {error}")))
}

fn respond<Response: Serialize>(result: Result<Response>) -> std::result::Result<String, JsError> {
    result
        .and_then(|response| Ok(serde_json::to_string(&response)?))
        .map_err(|error| JsError::new(&error.0))
}
