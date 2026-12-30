//! Cloudlake's engine: GROQ queries, mutations, document actions, history and
//! listener matching over one dataset in a Durable Object's SQLite.
//!
//! The language itself (GROQ, Sanity's patch rules, document actions,
//! Mendoza patches) comes from Liberty's crates in `vendor/`. This crate
//! connects them to SQLite and gives JavaScript a few functions that take
//! and return JSON text. A failure is thrown as the JSON
//! `{"status": 400, "body": {...}}`.

mod alloc;
mod commit;
mod events;
mod fail;
mod history;
mod hooks;
mod host;
mod json;
mod parse;
mod plan;
mod query;
mod release;
mod schema;
mod source;
mod sql;

use std::cell::RefCell;

use serde::Deserialize;
use wasm_bindgen::prelude::*;

use events::{Change, Listener};
use fail::Fail;
use json::{Obj, array};

fn request<'a, T: Deserialize<'a>>(json: &'a str) -> Result<T, Fail> {
    serde_json::from_str(json).map_err(|e| Fail::internal(&format!("engine request: {e}")))
}

fn thrown(fail: Fail) -> JsValue {
    JsValue::from_str(&fail.json())
}

thread_local! {
    /// The last commit's changes, for `deliver`.
    static CHANGES: RefCell<Vec<Change>> = const { RefCell::new(Vec::new()) };
}

/// Creates the tables that are missing.
#[wasm_bindgen]
pub fn migrate() -> Result<(), JsValue> {
    for sql in schema::SCHEMA {
        host::run(sql, &[]).map_err(|e| thrown(e.into()))?;
    }
    Ok(())
}

/// Runs a query; returns the answer's fields as JSON without the braces.
#[wasm_bindgen]
pub fn query(json: &str) -> Result<Vec<u8>, JsValue> {
    request(json).and_then(query::query).map_err(thrown)
}

/// Applies a `/data/mutate` or `/data/actions` request. Call it inside a
/// storage transaction, then `deliver` once it is committed.
#[wasm_bindgen]
pub fn commit(json: &str) -> Result<String, JsValue> {
    let committed = request(json)
        .and_then(|request| commit::commit(&request))
        .map_err(thrown)?;
    CHANGES.set(committed.changes);
    Ok(committed.response)
}

/// The changes of the last commit as events for each listener: a JSON array
/// with one array of `{id, data}` per listener (or `{error}` when its query
/// failed). Forgets the changes.
#[wasm_bindgen]
pub fn deliver(listeners: &str) -> Result<String, JsValue> {
    let changes = CHANGES.take();
    let listeners: Vec<Listener> = request(listeners).map_err(thrown)?;
    if changes.is_empty() {
        return Ok(array(listeners.iter().map(|_| "[]")));
    }
    Ok(array(listeners.iter().map(|listener| {
        events::events(listener, &changes)
            .unwrap_or_else(|fail| Obj::new().raw("error", &fail.body).end())
    })))
}

/// What the last commit makes each webhook send (see `hooks::messages`).
/// Call it before `deliver`, which forgets the changes.
#[wasm_bindgen]
pub fn hook_messages(hooks: &str) -> Result<String, JsValue> {
    let hooks: Vec<hooks::Hook> = request(hooks).map_err(thrown)?;
    Ok(CHANGES.with_borrow(|changes| hooks::messages(&hooks, changes)))
}

/// Refuses a webhook whose filter or projection does not compile.
#[wasm_bindgen]
pub fn check_hook(hook: &str) -> Result<(), JsValue> {
    request(hook)
        .and_then(|hook| hooks::check(&hook))
        .map_err(thrown)
}

/// The documents the last commit changed, as `[{"id","type"}]`.
#[wasm_bindgen]
pub fn changed() -> String {
    CHANGES.with_borrow(|changes| {
        array(changes.iter().map(|change| {
            let doc = change.after.as_ref().or(change.before.as_ref());
            Obj::new()
                .str("id", &change.id)
                .opt_str("type", doc.and_then(|d| d.get("_type")).and_then(|t| t.as_str()))
                .end()
        }))
    })
}

/// Checks a listener's query. Returns the event id its `welcome` carries.
#[wasm_bindgen]
pub fn listen(listener: &str) -> Result<String, JsValue> {
    let run = || {
        events::check(&request(listener)?)?;
        Ok(format!("@{}", events::head()?))
    };
    run().map_err(thrown)
}

/// The events a listener missed since event `last`, or `null` when it has to
/// start over.
#[wasm_bindgen]
pub fn replay(listener: &str, last: &str) -> Result<String, JsValue> {
    let run = || {
        let listener: Listener = request(listener)?;
        match events::missed(last)? {
            Some(changes) => events::events(&listener, &changes),
            None => Ok("null".to_owned()),
        }
    };
    run().map_err(thrown)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryRequest {
    ids: Vec<String>,
    revision: Option<String>,
    time_us: Option<f64>,
}

/// Documents as they were at a revision or time: a JSON array.
#[wasm_bindgen]
pub fn document_at(json: &str) -> Result<String, JsValue> {
    let run = || {
        let asked: HistoryRequest = request(json)?;
        let Some(seq) = history::seq_of(asked.revision.as_deref(), asked.time_us)? else {
            return Ok("[]".to_owned());
        };
        let mut documents = Vec::new();
        for id in &asked.ids {
            if let Some(doc) = history::at(id, seq)? {
                documents.push(doc.to_json_string());
            }
        }
        Ok(array(documents))
    };
    run().map_err(thrown)
}

/// The logged mutations of transaction `seq`.
#[wasm_bindgen]
pub fn mutations_of(seq: f64) -> Result<String, JsValue> {
    #[allow(clippy::cast_possible_truncation)]
    events::mutations_of(seq as i64).map_err(thrown)
}

/// `[live heap bytes, peak heap bytes since the last call, statements run]`.
#[wasm_bindgen]
pub fn usage() -> Vec<f64> {
    #[allow(clippy::cast_precision_loss)]
    let bytes = |n: usize| n as f64;
    vec![
        bytes(alloc::live()),
        bytes(alloc::take_peak()),
        f64::from(host::take_statements()),
    ]
}
