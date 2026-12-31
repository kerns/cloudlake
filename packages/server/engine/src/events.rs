//! `/data/listen`: which listeners a change concerns, and the events they
//! get, live or replayed from the log after a reconnect.

use std::sync::Arc;

use liberty_core::{DocumentId, DocumentVariant};
use liberty_groq::{
    DocumentSource, EvalContext, Mode, Query, Scan, ScanRequest, SourceError, Value as GroqValue,
    Guarantee, evaluate,
};
use liberty_value::Value;
use serde::Deserialize;

use crate::fail::Fail;
use crate::history;
use crate::host::{self, Bind};
use crate::json::{Obj, array, quote};
use crate::query::{Caller, compile};
use crate::source::DbSource;
use crate::sql::{Shape, View};

/// One document a transaction changed.
#[derive(Debug)]
pub struct Change {
    pub id: String,
    pub txid: String,
    pub author: String,
    pub time: String,
    pub before: Option<Value>,
    pub after: Option<Value>,
    pub prev_rev: Option<String>,
    /// JSON text: Mendoza patches and the mutations of this document.
    pub apply: String,
    pub revert: String,
    pub mutations: String,
}

/// What one `/data/listen` request asked for.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listener {
    pub query: String,
    #[serde(default)]
    pub params: liberty_groq::Params,
    #[serde(default)]
    pub include_result: bool,
    #[serde(default)]
    pub include_previous_revision: bool,
    #[serde(default = "yes")]
    pub include_mutations: bool,
    #[serde(default)]
    pub include_all_versions: bool,
    #[serde(default)]
    pub effects: bool,
    #[serde(default)]
    pub visibility: Option<String>,
    #[serde(flatten)]
    pub caller: Caller,
}

fn yes() -> bool {
    true
}

/// `doc` as the only document of `*`; `->` reads the dataset.
struct One<'a> {
    doc: &'a GroqValue,
    others: DbSource,
}

impl DocumentSource for One<'_> {
    fn scan(&self, _: &ScanRequest) -> Result<Scan<'_>, SourceError> {
        Ok(Scan {
            docs: Box::new(std::iter::once(Ok(self.doc.clone()))),
            guarantee: Guarantee::None,
        })
    }
    fn get(&self, ids: &[&str]) -> Result<Vec<Option<GroqValue>>, SourceError> {
        self.others.get(ids)
    }
}

struct Matcher {
    query: Arc<Query>,
    cx: EvalContext,
}

impl Matcher {
    fn new(listener: &Listener) -> Result<Self, Fail> {
        let cx = listener.caller.context(listener.params.clone());
        let query = compile(&listener.query, Mode::Normal, &listener.caller, &cx)?;
        Ok(Self { query, cx })
    }

    fn matches(&self, listener: &Listener, doc: Option<&Value>) -> Result<bool, Fail> {
        let Some(doc) = doc else { return Ok(false) };
        let doc = GroqValue::from(doc);
        let one = One {
            doc: &doc,
            others: DbSource::new(
                View {
                    shape: Shape::Raw,
                    public_only: listener.caller.public_only,
                    nothing: false,
                },
                false,
                false,
            ),
        };
        let value = evaluate(&self.query, &one, &self.cx)
            .map_err(|e| crate::fail::query_error(e, &listener.query))?;
        Ok(match value {
            GroqValue::Array(items) => !items.is_empty(),
            GroqValue::Null => false,
            _ => true,
        })
    }
}

/// Refuses a listener whose query does not compile, before it is opened.
pub fn check(listener: &Listener) -> Result<(), Fail> {
    Matcher::new(listener).map(|_| ())
}

/// The events of `changes` for `listener`: a JSON array of `{id, data}`.
/// Changes of one transaction must be next to each other.
pub fn events(listener: &Listener, changes: &[Change]) -> Result<String, Fail> {
    let matcher = Matcher::new(listener)?;
    let mut out = Vec::new();
    for of_txn in changes.chunk_by(|a, b| a.txid == b.txid) {
        let mut matched = Vec::new();
        for change in of_txn {
            if listener.caller.no_access
                || (listener.caller.public_only && change.id.contains('.'))
            {
                continue;
            }
            let version = change
                .id
                .parse::<DocumentId>()
                .is_ok_and(|id| matches!(id.variant(), DocumentVariant::Version(_)));
            if version && !listener.include_all_versions {
                continue;
            }
            let transition = match (
                matcher.matches(listener, change.before.as_ref())?,
                matcher.matches(listener, change.after.as_ref())?,
            ) {
                (true, true) => "update",
                (false, true) => "appear",
                (true, false) => "disappear",
                (false, false) => continue,
            };
            matched.push((change, transition));
        }
        let total = matched.len();
        for (at, (change, transition)) in matched.into_iter().enumerate() {
            out.push(event(listener, change, transition, at + 1, total));
        }
    }
    Ok(array(out))
}

fn event(l: &Listener, change: &Change, transition: &str, at: usize, total: usize) -> String {
    let id = format!("{}#{}", change.txid, change.id);
    let mut data = Obj::new()
        .str("eventId", &id)
        .str("documentId", &change.id)
        .str("transactionId", &change.txid)
        .str("identity", &change.author);
    if l.include_mutations {
        data = data.raw("mutations", &change.mutations);
    }
    data = data
        .opt_str("previousRev", change.prev_rev.as_deref())
        .str("resultRev", &change.txid);
    if l.include_result
        && let Some(after) = &change.after
    {
        data = data.raw("result", &after.to_json_string());
    }
    if l.include_previous_revision {
        let before = change
            .before
            .as_ref()
            .map_or_else(|| "null".to_owned(), Value::to_json_string);
        data = data.raw("previous", &before);
    }
    if l.effects {
        let effects = Obj::new()
            .raw("apply", &change.apply)
            .raw("revert", &change.revert);
        data = data.raw("effects", &effects.end());
    }
    let data = data
        .str("timestamp", &change.time)
        .str("transition", transition)
        .str("visibility", l.visibility.as_deref().unwrap_or("transaction"))
        .num("transactionTotalEvents", total)
        .num("transactionCurrentEvent", at)
        .end();
    Obj::new()
        .str("id", &id)
        .raw("data", &quote(&data))
        .end()
}

/// More missed changes than this and the listener starts over (`reset`).
const MAX_REPLAY: i64 = 2_000;

/// The position after event `id` (`txid#document`, or `@seq` from a
/// `welcome`), as a log number and a place within it.
fn position(id: &str) -> Result<Option<(i64, i64)>, Fail> {
    if let Some(seq) = id.strip_prefix('@') {
        return Ok(seq.parse().ok().map(|seq| (seq, i64::MAX >> 12)));
    }
    let Some((txid, doc)) = id.split_once('#') else {
        return Ok(None);
    };
    let row = host::first(
        "SELECT d.seq, d.at FROM log l JOIN log_docs d ON d.seq = l.seq \
         WHERE l.txid = ?1 AND d.doc_id = ?2",
        2,
        &[txid.into(), doc.into()],
    )?;
    row.map(|mut row| Ok((host::take(&mut row)?.int()?, host::take(&mut row)?.int()?)))
        .transpose()
}

/// The changes after event `last`, oldest first; `None` when they cannot be
/// told (an unknown event, or too many changes since).
pub fn missed(last: &str) -> Result<Option<Vec<Change>>, Fail> {
    let Some((seq, at)) = position(last)? else {
        return Ok(None);
    };
    let newest = head()?;
    if seq > newest {
        return Ok(None);
    }
    let place: [Bind; 2] = [seq.into(), at.into()];
    let count = host::first(
        "SELECT COUNT(*) FROM (SELECT 1 FROM log_docs WHERE (seq, at) > (?1, ?2) LIMIT 2001)",
        1,
        &place,
    )?
    .map(|mut row| host::take(&mut row)?.int())
    .transpose()?
    .unwrap_or(0);
    if count > MAX_REPLAY {
        return Ok(None);
    }
    // Newest first: each document is walked back from what it is now.
    let rows = host::open(
        "SELECT d.doc_id, d.prev_rev, d.rev, d.apply, d.revert, l.txid, l.author, l.time_us, l.seq \
         FROM log_docs d JOIN log l ON l.seq = d.seq WHERE (d.seq, d.at) > (?1, ?2) \
         ORDER BY d.seq DESC, d.at DESC",
        9,
        &place,
    )?;
    let mut states: std::collections::HashMap<String, Option<Value>> = Default::default();
    let mut changes = Vec::new();
    let mut bodies: Option<(i64, Value)> = None;
    for row in rows {
        let mut row = row?;
        let mut next = || host::take(&mut row);
        let id = next()?.text()?;
        let prev_rev = next()?.opt_text()?;
        let _rev = next()?;
        let (apply, revert) = (next()?.text()?, next()?.text()?);
        let (txid, author) = (next()?.text()?, next()?.text()?);
        let time = next()?.int()?;
        let seq = next()?.int()?;
        let after = match states.get(&id) {
            Some(doc) => doc.clone(),
            None => history::at(&id, newest)?,
        };
        let before = history::revert(after.as_ref(), revert.as_bytes(), prev_rev.as_deref())?;
        states.insert(id.clone(), before.clone());
        if bodies.as_ref().map(|(of, _)| *of) != Some(seq) {
            bodies = Some((seq, history::parse_value(mutations_of(seq)?.as_bytes())?));
        }
        let mutations = bodies
            .as_ref()
            .and_then(|(_, all)| all.as_array())
            .map(|all| {
                array(
                    all.iter()
                        .filter(|one| names(one) == Some(&id))
                        .map(Value::to_json_string),
                )
            })
            .unwrap_or_else(|| "[]".to_owned());
        changes.push(Change {
            id,
            txid,
            author,
            time: liberty_core::Timestamp::from_micros(time)
                .map(liberty_core::Timestamp::event_text)
                .unwrap_or_default(),
            before,
            after,
            prev_rev,
            apply,
            revert,
            mutations,
        });
        crate::source::check_memory()?;
    }
    changes.reverse();
    Ok(Some(changes))
}

/// The document a logged mutation names.
pub fn names(mutation: &Value) -> Option<&str> {
    let (_, body) = mutation.as_object()?.iter().next()?;
    body.get("_id").or_else(|| body.get("id"))?.as_str()
}

/// The logged mutations of transaction `seq`, as JSON text.
pub fn mutations_of(seq: i64) -> Result<String, Fail> {
    let whole = host::first(
        "SELECT mutations FROM log WHERE seq = ?1",
        1,
        &[seq.into()],
    )?
    .map(|mut row| host::take(&mut row)?.opt_text())
    .transpose()?
    .flatten();
    if let Some(text) = whole {
        return Ok(text);
    }
    let mut text = String::new();
    for row in host::open(
        "SELECT text FROM log_parts WHERE seq = ?1 ORDER BY part",
        1,
        &[seq.into()],
    )? {
        text.push_str(&host::take(&mut row?)?.text()?);
    }
    Ok(if text.is_empty() { "[]".to_owned() } else { text })
}

/// The number of the newest transaction (0: none).
pub fn head() -> Result<i64, Fail> {
    Ok(
        host::first("SELECT seq FROM log ORDER BY seq DESC LIMIT 1", 1, &[])?
            .map(|mut row| host::take(&mut row)?.int())
            .transpose()?
            .unwrap_or(0),
    )
}
