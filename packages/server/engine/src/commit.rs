//! `/data/mutate` and `/data/actions`: plan the transaction with the
//! mutation engine, then write the documents and one log entry. The caller
//! runs this inside `transactionSync`, so an error leaves nothing behind.

use std::collections::{BTreeMap, BTreeSet};

use liberty_core::{DocumentId, DocumentVariant, Rev, Timestamp, TransactionId};
use liberty_groq::{
    DocumentSource, Guarantee, Mode, Scan, ScanRequest, SourceError, Value as GroqValue, evaluate,
};
use liberty_mendoza::create_double_patch;
use liberty_mutate::{
    Action, ActionError, ActionPatch, ActionSource, ArrayKeys, Delete, DeleteHistory, Document,
    DocumentFamily, IdGenerator, IfExists, Mutation, Operation, Semantics, StoredDocument, Touched,
    TxnContext, TxnError, TxnPlan, TxnSource, TxnView, VersionAction, VersionCreate,
    decode_mutations, expand_actions, plan_transaction,
};
use liberty_value::{JsFormatter, Object, Str, Value};
use liberty_wire::actions::{Action as Wire, ActionsRequest, IfExists as WireIfExists, target_id};
use serde::{Deserialize, Serialize};

use crate::events::{Change, mutations_of, names};
use crate::fail::{Fail, Item, action_error, mutation_error};
use crate::history::{SNAPSHOT_EVERY, parse_value, without_rev};
use crate::host::{self, Bind};
use crate::json::{Obj, array};
use crate::query::{Caller, compile};
use crate::release;
use crate::source::DbSource;
use crate::sql::{Shape, View, variant_name};

/// A Durable Object's SQLite holds at most 2 MB per row.
const MAX_BODY_BYTES: usize = 1_900_000;
/// Text per log row; longer mutations continue in `log_parts`.
const PART_BYTES: usize = 1_000_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitRequest {
    /// The request body as sent.
    pub body: String,
    /// `/data/actions` rather than `/data/mutate`.
    #[serde(default)]
    pub actions: bool,
    pub author: String,
    #[serde(default)]
    pub transaction_id: Option<String>,
    #[serde(default)]
    pub return_ids: bool,
    #[serde(default)]
    pub return_documents: bool,
    #[serde(default)]
    pub dry_run: bool,
    #[serde(default)]
    pub auto_generate_array_keys: bool,
    /// Import: references may point to documents that come later.
    #[serde(default)]
    pub skip_references: bool,
    #[serde(flatten)]
    pub caller: Caller,
}

pub struct Committed {
    /// The HTTP answer.
    pub response: String,
    pub changes: Vec<Change>,
}

struct Ids;

impl IdGenerator for Ids {
    fn document_id(&mut self) -> Str {
        Str::from(host::uuid())
    }
    fn array_key(&mut self) -> Str {
        let uuid = host::uuid();
        Str::from(uuid.bytes().filter(|b| *b != b'-').take(12).map(char::from).collect::<String>())
    }
}

/// The dataset as the mutation engine reads it.
struct Stored<'a> {
    caller: &'a Caller,
}

impl TxnSource for Stored<'_> {
    type Error = Fail;

    fn document(&mut self, id: &DocumentId) -> Result<Option<StoredDocument>, Fail> {
        let row = host::first(
            "SELECT rev, updated_us, CAST(body AS BLOB) FROM documents WHERE id = ?1",
            3,
            &[id.to_string().into()],
        )?;
        row.map(|mut row| {
            let rev: Rev = host::take(&mut row)?
                .text()?
                .parse()
                .map_err(|e| Fail::internal(&format!("stored revision: {e}")))?;
            let updated_at = Timestamp::from_micros(host::take(&mut row)?.int()?)
                .map_err(|e| Fail::internal(&format!("stored time: {e}")))?;
            let body = parse_value(&host::take(&mut row)?.bytes()?)?;
            Ok(StoredDocument {
                rev,
                updated_at,
                body,
            })
        })
        .transpose()
    }

    fn select(
        &mut self,
        query: &str,
        params: &Object,
        view: &TxnView<'_>,
        limit: usize,
    ) -> Result<Vec<DocumentId>, Fail> {
        let params = serde_json::from_str(&Value::Object(params.clone()).to_json_string())
            .map_err(|e| Fail::bad_request(&e.to_string()))?;
        let cx = self.caller.context(params);
        let compiled = compile(query, Mode::Normal, self.caller, &cx)?;
        let source = Selection {
            db: DbSource::new(
                View {
                    shape: Shape::Raw,
                    public_only: false,
                    nothing: false,
                },
                false,
                false,
            ),
            view,
        };
        let value =
            evaluate(&compiled, &source, &cx).map_err(|e| crate::fail::query_error(e, query))?;
        let id_of = |value: &GroqValue| {
            value
                .as_object()
                .and_then(|object| object.get("_id"))
                .and_then(GroqValue::as_str)
                .and_then(|id| id.parse::<DocumentId>().ok())
                .ok_or_else(|| {
                    Fail::bad_request("the query of a mutation must select whole documents")
                })
        };
        match &value {
            GroqValue::Null => Ok(Vec::new()),
            GroqValue::Array(items) => items.iter().take(limit).map(id_of).collect(),
            one => Ok(vec![id_of(one)?]),
        }
    }
}

impl ActionSource for Stored<'_> {
    fn family_members(&mut self, families: &[DocumentFamily]) -> Result<Vec<DocumentId>, Fail> {
        let bases: Vec<&str> = families.iter().map(DocumentFamily::base).collect();
        let list = serde_json::to_string(&bases).unwrap_or_default();
        host::open(
            "SELECT id FROM documents WHERE base IN (SELECT value FROM json_each(?1))",
            1,
            &[list.into()],
        )?
        .map(|row| {
            host::take(&mut row?)?
                .text()?
                .parse()
                .map_err(|e| Fail::internal(&format!("stored id: {e}")))
        })
        .collect()
    }
}

/// The dataset with the transaction's changes so far on top.
struct Selection<'a> {
    db: DbSource,
    view: &'a TxnView<'a>,
}

impl Selection<'_> {
    fn touched(&self, doc: &GroqValue) -> bool {
        doc.as_object()
            .and_then(|o| o.get("_id"))
            .and_then(GroqValue::as_str)
            .and_then(|id| id.parse::<DocumentId>().ok())
            .is_some_and(|id| self.view.get(&id).is_some())
    }
}

impl DocumentSource for Selection<'_> {
    fn scan(&self, request: &ScanRequest) -> Result<Scan<'_>, SourceError> {
        let changed: Vec<GroqValue> = self
            .view
            .touched()
            .filter_map(|(_, doc)| doc.map(GroqValue::from))
            .collect();
        if self.view.touched().next().is_none() {
            return self.db.scan(request);
        }
        let stored = self.db.scan(&ScanRequest {
            slice: None,
            ..request.clone()
        })?;
        let unchanged = stored
            .docs
            .filter(move |doc| !doc.as_ref().is_ok_and(|doc| self.touched(doc)));
        Ok(Scan {
            docs: Box::new(unchanged.chain(changed.into_iter().map(Ok))),
            guarantee: Guarantee::None,
        })
    }

    fn get(&self, ids: &[&str]) -> Result<Vec<Option<GroqValue>>, SourceError> {
        let stored = self.db.get(ids)?;
        Ok(ids
            .iter()
            .zip(stored)
            .map(|(id, stored)| {
                let touched = id.parse::<DocumentId>().ok().and_then(|id| self.view.get(&id));
                match touched {
                    Some(Touched::Present(doc)) => Some(GroqValue::from(doc)),
                    Some(Touched::Absent) => None,
                    None => stored,
                }
            })
            .collect())
    }
}

/// Wire actions as the engine's. Adapted from Liberty's
/// `routes/data/actions/decode.rs` (MIT).
fn decode_action(wire: Wire<Value, Value>) -> Result<Action, String> {
    let history = |purge: Option<bool>| {
        if purge == Some(true) {
            DeleteHistory::Purge
        } else {
            DeleteHistory::Keep
        }
    };
    let document = |body: Value| Document::from_client(body).map_err(|e| e.to_string());
    Ok(match wire {
        Wire::Create(a) => Action::Create {
            published: a.published_id,
            document: document(a.attributes)?,
            if_exists: match a.if_exists {
                WireIfExists::Fail => IfExists::Fail,
                WireIfExists::Ignore => IfExists::Ignore,
            },
        },
        Wire::Edit(a) => Action::Edit {
            patch: ActionPatch::decode(&a.patch).map_err(|e| e.to_string())?,
            target: target_id(a.draft_id, a.version_id).map_err(|e| e.to_string())?,
            published: a.published_id,
        },
        Wire::Publish(a) => Action::Publish {
            source: target_id(a.draft_id, a.version_id).map_err(|e| e.to_string())?,
            published: a.published_id,
            if_source_revision: a.if_draft_revision_id,
            if_published_revision: a.if_published_revision_id,
        },
        Wire::Unpublish(a) => Action::Unpublish {
            draft: target_id(a.draft_id, a.version_id).map_err(|e| e.to_string())?,
            published: a.published_id,
        },
        Wire::Delete(a) => Action::Delete {
            published: a.published_id,
            include_drafts: a.include_drafts,
            history: history(a.purge),
        },
        Wire::Discard(a) => Action::Discard {
            target: target_id(a.draft_id, a.version_id).map_err(|e| e.to_string())?,
            history: history(a.purge),
            if_revision: None,
        },
        Wire::ReplaceDraft(a) => Action::ReplaceDraft {
            published: a.published_id,
            document: document(a.attributes)?,
        },
        Wire::VersionCreate(a) => {
            Action::Version(VersionAction::Create(match (a.document, a.base_id, a.version_id) {
                (Some(body), None, None) => VersionCreate::Document {
                    published: a.published_id,
                    document: document(body)?,
                },
                (None, Some(base), Some(version)) => VersionCreate::Copy {
                    published: a.published_id,
                    base,
                    version,
                    if_base_revision: a.if_base_revision_id,
                },
                _ => {
                    return Err(
                        "version.create needs either `document`, or `baseId` and `versionId`"
                            .to_owned(),
                    );
                }
            }))
        }
        Wire::VersionDiscard(a) => Action::Version(VersionAction::Discard {
            version: a.version_id,
            history: history(a.purge),
            if_revision: None,
        }),
        Wire::VersionReplace(a) => Action::Version(VersionAction::Replace {
            document: document(a.document)?,
        }),
        Wire::VersionUnpublish(a) => Action::Version(VersionAction::Unpublish {
            version: a.version_id,
            published: a.published_id,
        }),
        wire if wire.is_release() => {
            return Err("release actions cannot be combined with other actions".to_owned());
        }
        _ => return Err("content variants are not supported".to_owned()),
    })
}

fn decode_all<T>(
    wire: Vec<Wire<Value, Value>>,
    decode: impl Fn(Wire<Value, Value>) -> Result<T, String>,
) -> Result<Vec<T>, Fail> {
    wire.into_iter()
        .enumerate()
        .map(|(index, wire)| {
            decode(wire).map_err(|e| Fail::bad_request(&format!("action index {index}: {e}")))
        })
        .collect()
}

pub fn commit(request: &CommitRequest) -> Result<Committed, Fail> {
    let mut txid = request.transaction_id.clone();
    let mut dry_run = request.dry_run;
    let mut actions = None;
    let mut releases = None;
    let mut mutations = Vec::new();
    if request.actions {
        let body: ActionsRequest<Value, Value> = serde_json::from_str(&request.body)
            .map_err(|e| Fail::bad_request(&format!("invalid request body: {e}")))?;
        if let Some(id) = body.transaction_id {
            txid = Some(id.to_string());
        }
        dry_run |= body.dry_run;
        if body.actions.first().is_some_and(Wire::is_release) {
            releases = Some(decode_all(body.actions, release::decode)?);
        } else {
            actions = Some(decode_all(body.actions, decode_action)?);
        }
    } else {
        let body = Value::from_slice(request.body.as_bytes())
            .map_err(|e| Fail::bad_request(&format!("invalid request body: {e}")))?;
        if let Some(id) = body.get("transactionId").and_then(Value::as_str) {
            txid = Some(id.to_owned());
        }
        dry_run |= body.get("dryRun").and_then(Value::as_bool) == Some(true);
        let Some(list) = body.get("mutations").and_then(Value::as_array) else {
            return Err(Fail::bad_request("the request body needs a `mutations` array"));
        };
        mutations = decode_mutations(list).map_err(|e| {
            Fail::mutation(400, Some(e.index), Item::invalid(e.kind.to_string()))
        })?;
    }

    let txid: TransactionId = txid
        .unwrap_or_else(host::uuid)
        .parse()
        .map_err(|e: liberty_core::RevisionError| Fail::bad_request(&e.to_string()))?;
    if host::first("SELECT 1 FROM log WHERE txid = ?1", 1, &[txid.as_str().into()])?.is_some() {
        let error = Obj::new()
            .str(
                "description",
                &format!("A transaction with the ID \"{txid}\" already exists"),
            )
            .str("id", txid.as_str())
            .str("type", "transactionAlreadyExistsError");
        let body = Obj::new()
            .raw(
                "error",
                &Obj::new()
                    .str("description", "The mutation(s) failed: transaction already exists")
                    .raw("items", &array([Obj::new().raw("error", &error.end()).end()]))
                    .str("type", "mutationError")
                    .end(),
            )
            .end();
        return Err(Fail { status: 409, body });
    }

    // Times never go back, so the log is ordered by time as by number.
    #[allow(clippy::cast_possible_truncation)]
    let clock = Timestamp::from_micros((request.caller.now * 1000.0) as i64)
        .map_err(|e| Fail::internal(&e.to_string()))?;
    let last = host::first("SELECT time_us FROM log ORDER BY seq DESC LIMIT 1", 1, &[])?
        .map(|mut row| host::take(&mut row)?.int())
        .transpose()?;
    let now = match last {
        Some(last) => clock
            .after(Timestamp::from_micros(last).map_err(|e| Fail::internal(&e.to_string()))?),
        None => clock,
    };

    let mut ids = Ids;
    let mut source = Stored {
        caller: &request.caller,
    };
    let mut cx = TxnContext {
        transaction: &txid,
        now,
        semantics: Semantics::ContentLake,
        array_keys: if request.auto_generate_array_keys {
            ArrayKeys::Generate
        } else {
            ArrayKeys::AsSent
        },
        max_selected: 10_000,
        ids: &mut ids,
    };
    let expansion = match actions {
        Some(actions) => {
            let expansion = expand_actions(&actions, &mut source, &cx).map_err(failed_action)?;
            mutations = expansion.mutations().to_vec();
            Some(expansion)
        }
        None => None,
    };
    if let Some(actions) = &releases {
        mutations = release::expand(actions, &mut source, &mut cx)?;
    }
    let plan = plan_transaction(&mutations, &mut source, &mut cx).map_err(|error| {
        match (&expansion, error) {
            (Some(expansion), error) => failed_action(expansion.plan_error(error)),
            (None, TxnError::Mutation(error)) => {
                let id = error.id.as_ref().map(ToString::to_string);
                mutation_error(error.index, id.as_deref(), &error.kind)
            }
            (None, TxnError::Source { error, .. }) => error,
        }
    })?;

    if releases.is_none() && !request.skip_references {
        release::check_locks(&plan)?;
    }

    let response = respond(request, &txid, &plan);
    if dry_run {
        return Ok(Committed {
            response,
            changes: Vec::new(),
        });
    }
    let changes = write(request, &txid, now, &mutations, &plan)?;
    Ok(Committed { response, changes })
}

fn failed_action(error: ActionError<Fail>) -> Fail {
    match error {
        ActionError::Item { index, kind } => action_error(index, &kind),
        ActionError::Source { error, .. } => error,
    }
}

fn respond(request: &CommitRequest, txid: &TransactionId, plan: &TxnPlan<'_>) -> String {
    if request.actions {
        return Obj::new().str("transactionId", txid.as_str()).end();
    }
    let answer = Obj::new().str("transactionId", txid.as_str());
    if !request.return_ids && !request.return_documents {
        return answer.raw("results", "[]").end();
    }
    let results = plan.results().map(|result| {
        let operation = match result.operation {
            Operation::Create => "create",
            Operation::Update => "update",
            Operation::Delete => "delete",
            Operation::None => "none",
        };
        let one = Obj::new()
            .str("id", &result.id.to_string())
            .str("operation", operation);
        match result.document.filter(|_| request.return_documents) {
            Some(document) => one.raw("document", &document.to_json_string()).end(),
            None => one.end(),
        }
    });
    answer.raw("results", &array(results)).end()
}

/// Each mutation as it ran: generated ids filled in, and a mutation by query
/// as one per document it selected. By document.
fn executed(
    mutations: &[Mutation],
    plan: &TxnPlan<'_>,
) -> Result<Vec<(String, Value)>, Fail> {
    let mut wire: Vec<Option<Value>> = vec![None; mutations.len()];
    let mut out = Vec::new();
    for result in plan.results() {
        let id = result.id.to_string();
        let mutation = &mutations[result.mutation];
        let body = match (mutation, result.operation) {
            (_, Operation::None) => continue,
            (Mutation::Create(_), _) => entry("create", result.written),
            (Mutation::CreateOrReplace(_), _) => entry("createOrReplace", result.written),
            (Mutation::CreateIfNotExists(_), _) => entry("createIfNotExists", result.written),
            (Mutation::Delete(_) | Mutation::Patch(_), _) => {
                let slot = &mut wire[result.mutation];
                if slot.is_none() {
                    let mut json = Vec::new();
                    let mut writer =
                        serde_json::Serializer::with_formatter(&mut json, JsFormatter);
                    mutation
                        .serialize(&mut writer)
                        .map_err(|e| Fail::internal(&e.to_string()))?;
                    *slot = Some(parse_value(&json)?);
                }
                named(slot.as_ref(), &id)
            }
        };
        out.push((id, body));
    }
    Ok(out)
}

fn entry(kind: &str, body: Option<&Value>) -> Value {
    let mut object = Object::new();
    object.insert(kind, body.cloned().unwrap_or(Value::Null));
    Value::Object(object)
}

/// A `patch` or `delete` naming document `id` instead of a query.
fn named(wire: Option<&Value>, id: &str) -> Value {
    let Some(Value::Object(wire)) = wire else {
        return Value::Null;
    };
    let mut out = Object::new();
    for (kind, body) in wire.iter() {
        let mut fields = Object::new();
        fields.insert("id", Value::from(id));
        if let Value::Object(body) = body {
            for (name, value) in body.iter() {
                if !matches!(name.as_str(), "id" | "query" | "params") {
                    fields.insert(name.clone(), value.clone());
                }
            }
        }
        out.insert(kind.clone(), Value::Object(fields));
    }
    Value::Object(out)
}

/// Every `_ref` in `value` with whether it is strong. A reference into
/// another dataset is never checked here.
fn references(value: &Value, out: &mut BTreeMap<String, bool>) {
    match value {
        Value::Object(object) => {
            if let Some(target) = object.get("_ref").and_then(Value::as_str) {
                let weak = object.get("_weak").and_then(Value::as_bool) == Some(true)
                    || object.get("_dataset").is_some()
                    || object.get("_projectId").is_some();
                let strong = out.entry(target.to_owned()).or_insert(false);
                *strong |= !weak;
            }
            for (_, child) in object.iter() {
                references(child, out);
            }
        }
        Value::Array(items) => items.iter().for_each(|item| references(item, out)),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
    }
}

fn text(doc: &Value, name: &str) -> String {
    doc.get(name).and_then(Value::as_str).unwrap_or_default().to_owned()
}

fn write(
    request: &CommitRequest,
    txid: &TransactionId,
    now: Timestamp,
    mutations: &[Mutation],
    plan: &TxnPlan<'_>,
) -> Result<Vec<Change>, Fail> {
    if plan.writes().next().is_none() {
        return Ok(Vec::new());
    }
    let ran = executed(mutations, plan)?;
    let log = array(ran.iter().map(|(_, body)| body.to_json_string()));
    let seq = append_log(txid, &request.author, now, &log)?;

    let mut changes = Vec::new();
    let mut deleted = Vec::new();
    let mut linked: Vec<(String, Vec<String>)> = Vec::new();
    for (at, doc) in plan.writes().enumerate() {
        let id = doc.id.to_string();
        let mut before_refs = BTreeMap::new();
        if let Some(before) = doc.before {
            references(&before.body, &mut before_refs);
        }
        if let Some(after) = doc.after {
            let body = after
                .to_json_string_without_nul()
                .map_err(|e| Fail::mutation(400, None, Item::invalid(format!("Document \"{id}\": {e}"))))?;
            if body.len() > MAX_BODY_BYTES {
                return Err(Fail::mutation(
                    413,
                    None,
                    Item::invalid(format!(
                        "Document \"{id}\" is {} bytes; a document may have at most {MAX_BODY_BYTES}",
                        body.len()
                    )),
                ));
            }
            let mut refs = BTreeMap::new();
            references(after, &mut refs);
            let rid = store(doc.id, after, txid, doc.updated_at, body)?;
            if refs != before_refs {
                host::run("DELETE FROM refs WHERE src = ?1", &[rid.into()])?;
                let list = serde_json::to_string(&refs).unwrap_or_default();
                host::run(
                    "INSERT INTO refs (src, ref, strong) SELECT ?1, key, value FROM json_each(?2)",
                    &[rid.into(), list.into()],
                )?;
                let added: Vec<String> = refs
                    .into_iter()
                    .filter(|(to, strong)| *strong && before_refs.get(to) != Some(&true))
                    .map(|(to, _)| to)
                    .collect();
                if !added.is_empty() {
                    linked.push((id.clone(), added));
                }
            }
        } else {
            host::run(
                "DELETE FROM refs WHERE src = (SELECT rid FROM documents WHERE id = ?1)",
                &[id.as_str().into()],
            )?;
            host::run("DELETE FROM documents WHERE id = ?1", &[id.as_str().into()])?;
            deleted.push(id.clone());
        }

        let (left, right) = (
            without_rev(doc.before.map(|before| &before.body)),
            without_rev(doc.after),
        );
        let (apply, undo) = create_double_patch(&left, &right)
            .map_err(|e| Fail::internal(&format!("diff: {e}")))?;
        let (apply, undo) = (
            apply.to_value().to_json_string(),
            undo.to_value().to_json_string(),
        );
        let n = host::first(
            "SELECT n FROM log_docs WHERE doc_id = ?1 ORDER BY seq DESC LIMIT 1",
            1,
            &[id.as_str().into()],
        )?
        .map(|mut row| host::take(&mut row)?.int())
        .transpose()?
        .unwrap_or(0)
            + 1;
        let prev_rev = doc.before.map(|before| before.rev.to_string());
        let rev = doc.after.map(|_| txid.to_string());
        #[allow(clippy::cast_possible_wrap)]
        host::run(
            "INSERT INTO log_docs (seq, at, doc_id, n, prev_rev, rev, apply, revert) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            &[
                seq.into(),
                (at as i64).into(),
                id.as_str().into(),
                n.into(),
                prev_rev.clone().into(),
                rev.into(),
                apply.as_str().into(),
                undo.as_str().into(),
            ],
        )?;
        if n % SNAPSHOT_EVERY == 0
            && let Some(after) = doc.after
        {
            host::run(
                "INSERT INTO snapshots (doc_id, seq, body) VALUES (?1, ?2, ?3)",
                &[id.as_str().into(), seq.into(), after.to_json_string().into()],
            )?;
        }
        changes.push(Change {
            mutations: array(
                ran.iter()
                    .filter(|(of, _)| *of == id)
                    .map(|(_, body)| body.to_json_string()),
            ),
            id,
            txid: txid.to_string(),
            author: request.author.clone(),
            time: now.event_text(),
            before: doc.before.map(|before| before.body.clone()),
            after: doc.after.cloned(),
            prev_rev,
            apply,
            revert: undo,
        });
    }
    if !request.skip_references {
        check_references(&deleted, &linked)?;
    }
    let purged: BTreeSet<String> = plan
        .results()
        .filter(|result| {
            matches!(
                mutations[result.mutation],
                Mutation::Delete(Delete { history: DeleteHistory::Purge, .. })
            )
        })
        .map(|result| result.id.to_string())
        .collect();
    purge(&purged, seq, &changes)?;
    Ok(changes)
}

fn store(
    id: &DocumentId,
    doc: &Value,
    txid: &TransactionId,
    updated_at: Timestamp,
    body: String,
) -> Result<i64, Fail> {
    let gone = matches!(id.variant(), DocumentVariant::Version(_))
        && doc
            .get("_system")
            .and_then(|system| system.get("delete"))
            .and_then(Value::as_bool)
            == Some(true);
    let full = id.to_string();
    let public = i64::from(!full.contains('.'));
    let row = host::first(
        "INSERT INTO documents \
           (id, base, variant, type, rev, created_at, updated_at, updated_us, pub, gone, body) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) \
         ON CONFLICT (id) DO UPDATE SET type = excluded.type, rev = excluded.rev, \
           created_at = excluded.created_at, updated_at = excluded.updated_at, \
           updated_us = excluded.updated_us, gone = excluded.gone, body = excluded.body \
         RETURNING rid",
        1,
        &[
            full.into(),
            id.base().into(),
            variant_name(id.variant()).into(),
            text(doc, "_type").into(),
            txid.as_str().into(),
            text(doc, "_createdAt").into(),
            text(doc, "_updatedAt").into(),
            updated_at.micros().into(),
            public.into(),
            i64::from(gone).into(),
            body.into(),
        ],
    )?;
    let mut row = row.ok_or_else(|| Fail::internal("the document was not stored"))?;
    Ok(host::take(&mut row)?.int()?)
}

fn append_log(
    txid: &TransactionId,
    author: &str,
    now: Timestamp,
    mutations: &str,
) -> Result<i64, Fail> {
    let row = host::first(
        "INSERT INTO log (txid, author, time_us) VALUES (?1, ?2, ?3) RETURNING seq",
        1,
        &[txid.as_str().into(), author.into(), now.micros().into()],
    )?;
    let mut row = row.ok_or_else(|| Fail::internal("the log entry was not stored"))?;
    let seq = host::take(&mut row)?.int()?;
    write_mutations(seq, mutations)?;
    Ok(seq)
}

/// In the log entry itself, or in parts when that is too long for one row.
fn write_mutations(seq: i64, mutations: &str) -> Result<(), Fail> {
    let short = mutations.len() <= PART_BYTES;
    host::run(
        "UPDATE log SET mutations = ?2 WHERE seq = ?1",
        &[seq.into(), if short { mutations.into() } else { Bind::Null }],
    )?;
    if !short {
        let mut rest = mutations;
        let mut part = 0_i64;
        while !rest.is_empty() {
            let end = rest.floor_char_boundary(PART_BYTES);
            host::run(
                "INSERT INTO log_parts (seq, part, text) VALUES (?1, ?2, ?3)",
                &[seq.into(), part.into(), rest[..end].into()],
            )?;
            rest = &rest[end..];
            part += 1;
        }
    }
    Ok(())
}

/// The Content Lake keeps strong references whole: a document something
/// refers to cannot be deleted, and a reference needs its target.
fn check_references(deleted: &[String], linked: &[(String, Vec<String>)]) -> Result<(), Fail> {
    for id in deleted {
        let by = host::open(
            "SELECT s.id FROM refs r JOIN documents s ON s.rid = r.src \
             WHERE r.ref = ?1 AND r.strong = 1 LIMIT 100",
            1,
            &[id.as_str().into()],
        )?
        .map(|row| host::take(&mut row?)?.text())
        .collect::<Result<Vec<_>, _>>()?;
        if !by.is_empty() {
            return Err(Fail::mutation(409, None, Item::referenced(id, &by)));
        }
    }
    for (id, targets) in linked {
        let list = serde_json::to_string(targets).unwrap_or_default();
        let missing = host::first(
            "SELECT value FROM json_each(?1) WHERE value NOT IN (SELECT id FROM documents) LIMIT 1",
            1,
            &[list.into()],
        )?;
        if let Some(mut row) = missing {
            let to = host::take(&mut row)?.text()?;
            return Err(Fail::mutation(409, None, Item::dangling(id, &to)));
        }
    }
    Ok(())
}

/// `purge`: the history of the documents these deletes name goes too. What stays
/// is that they were deleted, so caches and listeners still hear of it.
fn purge(purged: &BTreeSet<String>, seq: i64, changes: &[Change]) -> Result<(), Fail> {
    let gone = |change: &&Change| change.after.is_none() && purged.contains(&change.id);
    for change in changes.iter().filter(gone) {
        let id = || Bind::from(change.id.as_str());
        // The log entries stay, without what they did to this document.
        let seqs = host::open("SELECT seq FROM log_docs WHERE doc_id = ?1", 1, &[id()])?
            .map(|row| host::take(&mut row?)?.int())
            .collect::<Result<Vec<_>, _>>()?;
        for of in seqs {
            let all = parse_value(mutations_of(of)?.as_bytes())?;
            let others = all.as_array().into_iter().flat_map(|all| all.iter());
            let left = array(
                others
                    .filter(|one| names(one) != Some(change.id.as_str()))
                    .map(Value::to_json_string),
            );
            host::run("DELETE FROM log_parts WHERE seq = ?1", &[of.into()])?;
            write_mutations(of, &left)?;
        }
        host::run(
            "DELETE FROM log_docs WHERE doc_id = ?1 AND seq <> ?2",
            &[id(), seq.into()],
        )?;
        host::run(
            "UPDATE log_docs SET prev_rev = NULL, apply = '[0,null]', revert = '[0,null]' \
             WHERE doc_id = ?1",
            &[id()],
        )?;
        host::run("DELETE FROM snapshots WHERE doc_id = ?1", &[id()])?;
    }
    Ok(())
}
