//! Old versions of documents, rebuilt from the log.

use liberty_mendoza::{Patch, apply_patch};
use liberty_value::Value;

use crate::fail::Fail;
use crate::host::{self, Bind};

/// A whole copy of a document is kept every this many changes, so rebuilding
/// any version undoes at most this many.
pub const SNAPSHOT_EVERY: i64 = 50;

pub fn parse_value(json: &[u8]) -> Result<Value, Fail> {
    Value::from_slice(json).map_err(|e| Fail::internal(&format!("stored JSON: {e}")))
}

/// `patch` undone on `after` (`None`: deleted), giving the document at
/// revision `prev_rev`. The patches leave `_rev` out, as the clients expect.
pub fn revert(
    after: Option<&Value>,
    patch: &[u8],
    prev_rev: Option<&str>,
) -> Result<Option<Value>, Fail> {
    let Some(prev_rev) = prev_rev else {
        return Ok(None);
    };
    let patch = Patch::from_value(&parse_value(patch)?)
        .map_err(|e| Fail::internal(&format!("stored patch: {e}")))?;
    let left = without_rev(after);
    let mut before = apply_patch(&left, &patch)
        .map_err(|e| Fail::internal(&format!("stored patch: {e}")))?;
    if let Some(object) = before.as_object_mut() {
        object.insert("_rev", Value::from(prev_rev));
    }
    Ok(Some(before))
}

/// The document as patches are computed on it: `null` when missing.
pub fn without_rev(doc: Option<&Value>) -> Value {
    match doc {
        Some(Value::Object(object)) => Value::Object(object.without("_rev")),
        Some(other) => other.clone(),
        None => Value::Null,
    }
}

/// Document `id` as transaction `seq` left it (`None`: it did not exist).
pub fn at(id: &str, seq: i64) -> Result<Option<Value>, Fail> {
    // Start from the nearest whole copy at or after `seq`.
    let snapshot = host::first(
        "SELECT seq, CAST(body AS BLOB) FROM snapshots WHERE doc_id = ?1 AND seq >= ?2 \
         ORDER BY seq LIMIT 1",
        2,
        &[id.into(), seq.into()],
    )?;
    let (from, mut doc) = match snapshot {
        Some(mut row) => {
            let from = host::take(&mut row)?.int()?;
            (Some(from), Some(parse_value(&host::take(&mut row)?.bytes()?)?))
        }
        None => {
            let current = host::first(
                "SELECT CAST(body AS BLOB) FROM documents WHERE id = ?1",
                1,
                &[id.into()],
            )?;
            let doc = current
                .map(|mut row| parse_value(&host::take(&mut row)?.bytes()?))
                .transpose()?;
            (None, doc)
        }
    };
    let rows = host::open(
        "SELECT prev_rev, CAST(revert AS BLOB) FROM log_docs WHERE doc_id = ?1 AND seq > ?2 \
         AND (?3 IS NULL OR seq <= ?3) ORDER BY seq DESC, at DESC",
        2,
        &[id.into(), seq.into(), from.map_or(Bind::Null, Bind::from)],
    )?;
    for row in rows {
        let mut row = row?;
        let prev_rev = host::take(&mut row)?.opt_text()?;
        let patch = host::take(&mut row)?.bytes()?;
        doc = revert(doc.as_ref(), &patch, prev_rev.as_deref())?;
    }
    Ok(doc)
}

/// Document `id` as it was before it was deleted, or as it is now.
pub fn last(id: &str) -> Result<Option<Value>, Fail> {
    let seq = host::first(
        "SELECT seq FROM log_docs WHERE doc_id = ?1 AND rev IS NOT NULL ORDER BY seq DESC LIMIT 1",
        1,
        &[id.into()],
    )?
    .map(|mut row| host::take(&mut row)?.int())
    .transpose()?;
    seq.map_or(Ok(None), |seq| at(id, seq))
}

/// The last transaction at or before a time or at a revision.
pub fn seq_of(revision: Option<&str>, time_us: Option<f64>) -> Result<Option<i64>, Fail> {
    let row = match (revision, time_us) {
        (Some(revision), _) => host::first(
            "SELECT seq FROM log WHERE txid = ?1",
            1,
            &[revision.into()],
        )?,
        (None, Some(time)) => host::first(
            "SELECT seq FROM log WHERE time_us <= ?1 ORDER BY time_us DESC, seq DESC LIMIT 1",
            1,
            &[Bind::Num(time)],
        )?,
        (None, None) => host::first("SELECT seq FROM log ORDER BY seq DESC LIMIT 1", 1, &[])?,
    };
    Ok(row.map(|mut row| host::take(&mut row)?.int()).transpose()?)
}
