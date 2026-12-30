//! Cloudlake: `order()` and `score()` over stored documents without holding
//! them. A sort keeps each document's keys and id; the documents are read
//! again, a few at a time, in the order found. Only for a source that reads
//! by id cheaply (`DocumentSource::has_indexes`): sorting a whole type then
//! needs memory for its keys, not its content.

use std::sync::Arc;

use super::{PipeArg, PipeFunc, Scorer, Sorter, rank};
use crate::Error;
use crate::eval::{Consumer, DocumentScan, Evaluator, Flow, OrderedScan, Scope, Sink, slice};
use crate::ir::{Node, NodeKind};
use crate::source::{DocumentSource, SourceError};
use crate::value::{Key, Value};

/// Documents read again at a time.
const CHUNK: usize = 32;

const SCORE: &str = "_score";

/// The elements a caller reads: positions `start..end`, negative ones from
/// the end.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Bounds {
    pub(crate) start: i64,
    pub(crate) end: i64,
}

impl Bounds {
    pub(crate) const ALL: Self = Self {
        start: 0,
        end: i64::MAX,
    };

    /// The first `count` elements.
    pub(crate) fn first(count: usize) -> Self {
        Self {
            start: 0,
            end: i64::try_from(count).unwrap_or(i64::MAX),
        }
    }

    fn whole(self) -> Option<(usize, usize)> {
        let position =
            |bound: i64| (bound >= 0).then(|| usize::try_from(bound).unwrap_or(usize::MAX));
        Some((position(self.start)?, position(self.end)?))
    }

    fn of(self, length: usize) -> (usize, usize) {
        let resolve = |bound: i64| {
            if bound >= 0 {
                usize::try_from(bound).unwrap_or(usize::MAX).min(length)
            } else {
                usize::try_from(bound.unsigned_abs())
                    .map_or(0, |back| length.saturating_sub(back))
            }
        };
        let (start, end) = (resolve(self.start), resolve(self.end));
        if start < end { (start, end) } else { (0, 0) }
    }
}

/// Streams the elements `bounds` of `node` to `sink` when it is a sort of
/// stored documents (or, for a slice from the end, a scan of them); `None`
/// (and nothing evaluated) when it is not.
pub(crate) fn recall<'s, S: DocumentSource + ?Sized>(
    ev: &mut Evaluator<'s, S>,
    node: &Node,
    bounds: Bounds,
    scope: &Scope<'_>,
    sink: &mut Sink<'_, 's, S>,
) -> Result<Option<()>, Error> {
    if !ev.source().has_indexes() || !sorted_documents(node) {
        return Ok(None);
    }
    if let (Some((start, end)), Some(scan)) = (bounds.whole(), OrderedScan::of_pipe(node)) {
        ev.tick()?;
        scan.stream(ev, slice(start, end), scope, &mut |ev, item, position| {
            if position >= end {
                return Ok(Flow::Break(()));
            }
            if position < start {
                return Ok(Flow::Continue(()));
            }
            sink(ev, item)
        })?;
        return Ok(Some(()));
    }
    if bounds.whole().is_some() && DocumentScan::of(node).is_some() {
        return Ok(None);
    }
    let count = bounds.whole().map_or(usize::MAX, |(_, end)| end);
    let found = entries(ev, node, count, scope)?;
    let (start, end) = bounds.of(found.len());
    let key = Key::from(SCORE);
    for chunk in found[start..end].chunks(CHUNK) {
        let ids: Vec<&str> = chunk.iter().map(|(id, _)| &**id).collect();
        let documents = ev.source().get(&ids)?;
        for (document, (_, score)) in documents.into_iter().zip(chunk) {
            let Some(mut document) = document else {
                return Err(unreadable());
            };
            if let (Some(score), Value::Object(attributes)) = (score, &mut document) {
                Arc::make_mut(attributes).insert(key.clone(), Value::number(*score));
            }
            ev.tick()?;
            if sink(ev, document)?.is_break() {
                return Ok(Some(()));
            }
        }
    }
    Ok(Some(()))
}

/// Whether `node` yields stored documents, whole, sorted by any number of
/// pipes.
fn sorted_documents(node: &Node) -> bool {
    match &node.kind {
        NodeKind::Pipe { base, .. } => sorted_documents(base),
        _ => DocumentScan::of(node).is_some(),
    }
}

/// Whether `node`'s elements carry a `_score` it computed.
fn scored(node: &Node) -> bool {
    match &node.kind {
        NodeKind::Pipe {
            func: PipeFunc::Score,
            ..
        } => true,
        NodeKind::Pipe { base, .. } => scored(base),
        _ => false,
    }
}

/// A document's id, and the `_score` it was given.
type Entry = (Arc<str>, Option<f64>);

/// The elements of `node` (a sort of documents) in order, at least the
/// first `count`.
fn entries<S: DocumentSource + ?Sized>(
    ev: &mut Evaluator<'_, S>,
    node: &Node,
    count: usize,
    scope: &Scope<'_>,
) -> Result<Vec<Entry>, Error> {
    let NodeKind::Pipe { base, func, args } = &node.kind else {
        let mut found = Vec::new();
        ev.each(
            node,
            scope,
            &mut |ev, item| {
                ev.output(1)?;
                found.push(entry(&item, false)?);
                Ok(Flow::Continue(()))
            },
            Consumer::Whole,
        )?;
        return Ok(found);
    };
    ev.tick()?;
    let has_score = scored(base);
    match func {
        PipeFunc::Order(rules) => {
            let mut sorter = Sorter::new(args, *rules);
            let mut found = Vec::new();
            ev.each(
                base,
                scope,
                &mut |ev, item| {
                    found.push(entry(&item, has_score)?);
                    #[allow(clippy::cast_precision_loss)]
                    let at = Value::Number((found.len() - 1) as f64);
                    sorter.add_as(ev, scope, &item, at)?;
                    Ok(Flow::Continue(()))
                },
                Consumer::Whole,
            )?;
            let order = sorter.finish_first(ev, count)?;
            Ok(order
                .iter()
                .filter_map(|at| {
                    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    let at = at.as_number()? as usize;
                    found.get(at).cloned()
                })
                .collect())
        }
        PipeFunc::Score => score(ev, base, args, scope),
    }
}

fn score<S: DocumentSource + ?Sized>(
    ev: &mut Evaluator<'_, S>,
    base: &Node,
    args: &[PipeArg],
    scope: &Scope<'_>,
) -> Result<Vec<Entry>, Error> {
    let mut scorer = Scorer::new(args);
    let mut found: Vec<(f64, Arc<str>)> = Vec::new();
    ev.each(
        base,
        scope,
        &mut |ev, item| {
            let mark = ev.mark();
            if let Some((score, _)) = scorer.score(ev, &item, scope)? {
                found.push((score, entry(&item, false)?.0));
            }
            let held = ev.held_since(mark);
            ev.release_held(held);
            Ok(Flow::Continue(()))
        },
        Consumer::Whole,
    )?;
    rank(&mut found);
    Ok(found
        .into_iter()
        .map(|(score, id)| (id, Some(score)))
        .collect())
}

fn entry(document: &Value, has_score: bool) -> Result<Entry, Error> {
    let attributes = document.as_object().ok_or_else(unreadable)?;
    let Some(Value::String(id)) = attributes.get("_id") else {
        return Err(unreadable());
    };
    let score = has_score
        .then(|| attributes.get(SCORE).and_then(Value::as_number))
        .flatten();
    Ok((Arc::clone(id), score))
}

fn unreadable() -> Error {
    SourceError::new("a scanned document could not be read again by its id").into()
}
