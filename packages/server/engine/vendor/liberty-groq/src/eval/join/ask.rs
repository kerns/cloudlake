//! Cloudlake: an indexed filter asked of a source that has its own indexes.
//!
//! The hash join (`scan`) reads every document once and keeps the domain in
//! memory, which suits a source across a network. A source beside the
//! evaluator with indexes of its own (`DocumentSource::has_indexes`) answers
//! each evaluation faster from them, with the enclosing element's keys as
//! constants, and nothing is held between evaluations.
//!
//! **Results** are the scan's: the constraints only leave out documents for
//! which a conjunct is not `true`, and every document returned is tested
//! with every conjunct.

use super::keys::evaluate;
use crate::Error;
use crate::eval::Evaluator;
use crate::eval::pushdown::{constant, joined, referencing};
use crate::eval::scope::Scope;
use crate::functions::reference_ids;
use crate::ir::{KeyTest, NodeKind, Probe, Side, Term};
use crate::source::{Constraint, DocumentSource, Residual, ScanRequest};

/// The documents `probe` may keep, by its conjuncts that are the same in
/// every evaluation.
pub(super) fn domain<S: DocumentSource + ?Sized>(
    ev: &Evaluator<'_, S>,
    probe: &Probe,
) -> ScanRequest {
    let sanity = ev.context().sanity.as_ref();
    ScanRequest {
        constraints: probe
            .conjuncts
            .iter()
            .flat_map(|conjunct| constant(conjunct, ev.params(), sanity))
            .collect(),
        residual: Residual::Some,
        ..ScanRequest::default()
    }
}

/// The documents `probe` may keep in this evaluation; `None` when no key
/// narrows them further than [`domain`].
pub(super) fn request<S: DocumentSource + ?Sized>(
    ev: &mut Evaluator<'_, S>,
    probe: &Probe,
    scope: &Scope<'_>,
) -> Result<Option<ScanRequest>, Error> {
    let mut keyed = Vec::new();
    for (conjunct, term) in probe.conjuncts.iter().zip(&probe.joins) {
        let Some(term) = term else { continue };
        let mut key = |node| {
            let mark = ev.budget().mark();
            let value = evaluate(ev, node, scope).map(|(value, _)| value);
            ev.budget().release(mark);
            value
        };
        let constraint = match (term, &conjunct.kind) {
            (Term::References, NodeKind::Call { args, .. }) => {
                let keys = args.iter().map(&mut key).collect::<Result<Vec<_>, _>>()?;
                let ids = reference_ids(&keys);
                Some(if ids.is_empty() {
                    Constraint::Or(Vec::new())
                } else {
                    Constraint::References(ids)
                })
            }
            (Term::Key { test, value }, NodeKind::Binary(_, left, right)) => {
                let (value, node) = match value {
                    Side::Left => (left, right),
                    Side::Right => (right, left),
                };
                let key = key(node)?;
                match test {
                    KeyTest::Equal | KeyTest::In => joined(*test, value, &key),
                    KeyTest::Contains => referencing(value, &key),
                }
            }
            _ => None,
        };
        keyed.extend(constraint);
    }
    if keyed.is_empty() {
        return Ok(None);
    }
    let mut request = domain(ev, probe);
    request.constraints.append(&mut keyed);
    Ok(Some(request))
}
