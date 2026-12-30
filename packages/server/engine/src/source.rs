//! `*` and `->` over the dataset's SQLite.
//!
//! A scan runs in two steps so a large dataset never enters memory: first
//! the row numbers of the candidates, in result order (from indexes and JSON
//! functions, no bodies), then the bodies in small chunks as the evaluator
//! asks for them. An `order()` on a document field reads only that field per
//! candidate and is sorted by the engine's own comparison, so the order is
//! exactly GROQ's.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

use liberty_groq::{
    CompareOp, Constraint, Direction, DocumentSource, Guarantee, OrderKey, Residual, Scalar, Scan, ScanRequest, SourceError,
    Value, total_compare,
};

use crate::host::{self, Bind, DbError, Row};
use crate::parse::{key, parse};
use crate::plan::{self, Plan, Step};
use crate::sql::{Operand, Pushed, Shape, View, push, push_all, pushes, reference_to};

/// Heap a query may use before a scan stops with a typed error. The object
/// has 128 MB for everything, JavaScript included.
pub const MAX_LIVE_BYTES: usize = 64 << 20;

/// Why a read failed.
#[derive(Debug, thiserror::Error)]
pub enum ReadError {
    #[error(transparent)]
    Db(#[from] DbError),
    #[error("stored document {0} does not parse: {1}")]
    Corrupt(String, String),
    #[error(
        "the query needs more memory than a dataset has ({} MB); filter, slice or project it",
        MAX_LIVE_BYTES >> 20
    )]
    TooLarge,
}

pub struct DbSource {
    view: View,
    /// Return everything unfiltered: the reference the tests compare with.
    reference: bool,
    /// Only when somebody asked for it.
    plan: Option<RefCell<Plan>>,
    lookups: RefCell<HashMap<String, Lookup>>,
    followed: RefCell<Followed>,
}

/// An index one query builds for itself: the rows by the value of one
/// attribute without an index, once a joined subquery keeps asking for it.
enum Lookup {
    Asked(u32),
    Built(HashMap<Key, Vec<i64>>),
    TooLarge,
}

#[derive(PartialEq, Eq, Hash)]
enum Key {
    Text(Arc<str>),
    Number(u64),
}

/// Asks before an index is built, and the most rows it may hold.
const BUILD_AFTER: u32 = 3;
const MAX_LOOKUP_ROWS: usize = 200_000;

/// Documents `->` read last: lists often follow the same few references.
#[derive(Default)]
struct Followed {
    documents: HashMap<String, Option<Value>>,
    bytes: usize,
}

const MAX_FOLLOWED_BYTES: usize = 4 << 20;

/// Where the rows of a scan stand.
struct Candidates {
    rids: Vec<i64>,
    guarantee: Guarantee,
    /// Which step of the plan reads them.
    step: Option<usize>,
}

impl DbSource {
    pub fn new(view: View, reference: bool, explain: bool) -> Self {
        Self {
            view,
            reference,
            plan: explain.then(RefCell::default),
            lookups: RefCell::default(),
            followed: RefCell::default(),
        }
    }

    /// The rows for a repeated `attribute == key`, from an index built for
    /// this query. `None`: not such a request, or not worth it yet.
    fn looked_up(&self, request: &ScanRequest) -> Result<Option<Vec<i64>>, ReadError> {
        if self.reference || !request.order.is_empty() || request.slice.is_some() {
            return Ok(None);
        }
        let found = request.constraints.iter().enumerate().find_map(|(at, constraint)| {
            let Constraint::Compare { path, op: CompareOp::Eq, value } = constraint else {
                return None;
            };
            let key = match value {
                Scalar::String(text) => Key::Text(Arc::clone(text)),
                Scalar::Number(n) => Key::Number((n + 0.0).to_bits()),
                _ => return None,
            };
            let Some(Operand::Json(json)) = self.view.operand(path) else {
                return None;
            };
            let indexed = json == "$.slug.current" || reference_to(path, CompareOp::Eq, value).is_some();
            (!indexed).then_some((at, key, json))
        });
        let Some((at, key, json)) = found else {
            return Ok(None);
        };
        let mut rest = request.constraints.clone();
        rest.remove(at);
        let mut lookups = self.lookups.borrow_mut();
        let lookup = lookups
            .entry(format!("{json} {rest:?}"))
            .or_insert(Lookup::Asked(0));
        if let Lookup::Asked(times) = lookup {
            *times += 1;
            if *times < BUILD_AFTER {
                return Ok(None);
            }
            *lookup = self.build(&rest, &json)?;
        }
        Ok(match lookup {
            Lookup::Built(rows) => Some(rows.get(&key).cloned().unwrap_or_default()),
            Lookup::Asked(_) | Lookup::TooLarge => None,
        })
    }

    fn build(&self, rest: &[Constraint], json: &str) -> Result<Lookup, ReadError> {
        let mut binds = Vec::new();
        let mut filter = self.view.visible(&mut binds);
        if let Pushed::Exact { sql, .. } | Pushed::Superset(Some(sql)) =
            push_all(rest, &self.view, &mut binds)
        {
            filter = format!("{filter} AND {sql}");
        }
        let sql = format!(
            "SELECT c.rid, c.body -> '{json}' FROM documents c WHERE {filter} \
             AND json_type(c.body, '{json}') IN ('text', 'integer', 'real') ORDER BY {}",
            self.view.presented()
        );
        let mut rows: HashMap<Key, Vec<i64>> = HashMap::new();
        let mut held = 0;
        for (count, row) in host::open(&sql, 2, &binds)?.enumerate() {
            if count >= MAX_LOOKUP_ROWS {
                return Ok(Lookup::TooLarge);
            }
            let mut row = row?;
            let rid = host::take(&mut row)?.int()?;
            let host::Col::Bytes(value) = host::take(&mut row)? else {
                continue;
            };
            let key = match parse(&value).map_err(|e| ReadError::Corrupt(rid.to_string(), e))? {
                Value::String(text) => Key::Text(text),
                Value::Number(n) => Key::Number((n + 0.0).to_bits()),
                _ => continue,
            };
            rows.entry(key).or_default().push(rid);
            held += 1;
            check_memory()?;
        }
        self.ran(plan::INDEX, || vec![("Attribute", json.trim_start_matches("$.").to_owned())], &sql, &binds, held);
        Ok(Lookup::Built(rows))
    }

    /// One document by presented id, remembering the last ones.
    fn follow(&self, id: &str) -> Result<Option<Value>, ReadError> {
        if let Some(known) = self.followed.borrow().documents.get(id) {
            return Ok(known.clone());
        }
        let before = crate::alloc::live();
        let document = self.lookup(&[id])?.into_iter().next().flatten();
        let mut followed = self.followed.borrow_mut();
        followed.bytes += crate::alloc::live().saturating_sub(before) + id.len() + 64;
        if followed.bytes > MAX_FOLLOWED_BYTES {
            *followed = Followed::default();
        }
        followed.documents.insert(id.to_owned(), document.clone());
        Ok(document)
    }

    /// What the query did, when asked to keep it.
    pub fn explained(&self) -> Option<String> {
        self.plan.as_ref().map(|plan| plan.borrow().text())
    }

    /// Costs nothing when nobody asked for the plan.
    fn ran(
        &self,
        title: &'static str,
        facts: impl FnOnce() -> Vec<(&'static str, String)>,
        sql: &str,
        binds: &[Bind],
        rows: usize,
    ) -> Option<usize> {
        let plan = self.plan.as_ref()?;
        let step = Step {
            title,
            facts: facts(),
            sql: sql.to_owned(),
        };
        plan.borrow_mut().ran(step, binds, rows)
    }

    /// Where each part of a scan is done. `order` and `slice`: by whom, when
    /// the scan does it.
    fn facts(&self, request: &ScanRequest, exact: bool, order: Option<&str>, slice: Option<&str>) -> Vec<(&'static str, String)> {
        let mut facts = Vec::new();
        let (inside, outside): (Vec<_>, Vec<_>) = request
            .constraints
            .iter()
            .partition(|one| pushes(one, &self.view));
        if !inside.is_empty() {
            facts.push(("Filter in SQLite", plan::conditions(inside, ", ")));
        }
        if !exact {
            let named = if outside.is_empty() { String::new() } else { format!("{}, ", plan::conditions(outside, ", ")) };
            facts.push(("Filter in the engine", format!("{named}on each document read, because SQLite covers only part of the filter")));
        } else if request.constraints.is_empty() {
            facts.push(("Filter", "none".to_owned()));
        }
        if !request.order.is_empty() {
            let by = order.unwrap_or("in the engine, after reading the documents");
            facts.push(("Order", format!("{}, {by}", plan::order(&request.order))));
        }
        if request.slice.is_some() {
            facts.push(("Slice", slice.unwrap_or("in the engine, on the documents that pass").to_owned()));
        }
        facts
    }

    fn candidates(&self, request: &ScanRequest) -> Result<Candidates, ReadError> {
        if let Some(rids) = self.looked_up(request)? {
            let step = self.ran(plan::LOOKUP, || self.facts(request, false, None, None), "", &[], rids.len());
            return Ok(Candidates {
                rids,
                guarantee: Guarantee::None,
                step,
            });
        }
        let mut binds = Vec::new();
        let mut filter = self.view.visible(&mut binds);
        let presented = self.view.presented();
        let mut exact = false;
        if !self.reference {
            match push_all(&request.constraints, &self.view, &mut binds) {
                Pushed::Exact { sql, .. } => {
                    filter = format!("{filter} AND {sql}");
                    exact = request.residual == Residual::None;
                }
                Pushed::Superset(Some(sql)) => filter = format!("{filter} AND {sql}"),
                Pushed::Superset(None) => {}
            }
        }
        if self.reference {
            let sql = format!("SELECT c.rid FROM documents c WHERE {filter} ORDER BY {presented}");
            return Ok(Candidates {
                rids: self.rids(&sql, &binds)?,
                guarantee: Guarantee::None,
                step: None,
            });
        }
        let in_order = |exact, sliced| match (exact, sliced) {
            (true, true) => Guarantee::Exact,
            (true, false) => Guarantee::FilteredOrdered,
            (false, _) => Guarantee::Ordered,
        };
        let slice = request.slice.filter(|_| exact);

        // Keys that are ASCII timestamps or ids: SQLite orders them as GROQ
        // does, from an index where there is one.
        if let Some(order) = self.system_order(&request.order) {
            let limit = slice.map_or(String::new(), |slice| {
                let count = slice.end.saturating_sub(slice.start);
                #[allow(clippy::cast_precision_loss)]
                let (count, start) = (Bind::Num(count as f64), Bind::Num(slice.start as f64));
                format!(
                    " LIMIT CAST({} AS INTEGER) OFFSET CAST({} AS INTEGER)",
                    push(&mut binds, count),
                    push(&mut binds, start)
                )
            });
            let sql = format!(
                "SELECT c.rid FROM documents c WHERE {filter} ORDER BY {order}{presented}{limit}"
            );
            let rids = self.rids(&sql, &binds)?;
            let facts = || self.facts(request, exact, Some("in SQLite"), slice.map(|_| "in SQLite"));
            let step = self.ran(plan::SCAN, facts, &sql, &binds, rids.len());
            return Ok(Candidates {
                rids,
                guarantee: in_order(exact, slice.is_some()),
                step,
            });
        }

        // Any other attribute: read the keys alone and sort them here.
        let operands: Option<Vec<Operand>> = request
            .order
            .iter()
            .map(|key| self.view.operand(&key.path))
            .collect();
        let Some(operands) = operands else {
            let sql = format!("SELECT c.rid FROM documents c WHERE {filter} ORDER BY {presented}");
            let rids = self.rids(&sql, &binds)?;
            let step = self.ran(plan::SCAN, || self.facts(request, exact, None, None), &sql, &binds, rids.len());
            return Ok(Candidates {
                rids,
                guarantee: if exact {
                    Guarantee::Filtered
                } else {
                    Guarantee::None
                },
                step,
            });
        };
        let columns: Vec<String> = operands.iter().map(Operand::json).collect();
        let sql = format!(
            "SELECT c.rid, {} FROM documents c WHERE {filter} ORDER BY {presented}",
            columns.join(", ")
        );
        let mut keyed: Vec<(i64, Box<[Value]>)> = Vec::new();
        for row in host::open(&sql, 1 + columns.len(), &binds)? {
            let mut row = row?;
            let rid = host::take(&mut row)?.int()?;
            let keys = row
                .map(|column| match column {
                    host::Col::Bytes(json) => parse(&json)
                        .map(scalar_only)
                        .map_err(|e| ReadError::Corrupt(rid.to_string(), e)),
                    _ => Ok(Value::Null),
                })
                .collect::<Result<_, _>>()?;
            keyed.push((rid, keys));
            check_memory()?;
        }
        let facts = || {
            let order = "in the engine, from the sort values of every document found";
            self.facts(request, exact, Some(order), slice.map(|_| "before the documents are read"))
        };
        let step = self.ran(plan::SCAN, facts, &sql, &binds, keyed.len());
        // Stable: equal keys stay in id order.
        keyed.sort_by(|(_, a), (_, b)| {
            request
                .order
                .iter()
                .zip(a.iter().zip(b.iter()))
                .map(|(key, (a, b))| key.direction.apply(total_compare(a, b)))
                .find(|ordering| ordering.is_ne())
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        let rids = keyed.into_iter().map(|(rid, _)| rid);
        let rids = match slice {
            Some(slice) => rids
                .skip(slice.start)
                .take(slice.end.saturating_sub(slice.start))
                .collect(),
            None => rids.collect(),
        };
        Ok(Candidates {
            rids,
            guarantee: in_order(exact, slice.is_some()),
            step,
        })
    }

    /// `ORDER BY` terms, each followed by a comma, when every key is `_id`,
    /// `_createdAt` or `_updatedAt` (or there are none).
    fn system_order(&self, keys: &[OrderKey]) -> Option<String> {
        let mut sql = String::new();
        for key in keys {
            let column = match key.path.keys() {
                [only] => match only.as_str() {
                    "_id" => self.view.presented(),
                    "_createdAt" => "c.created_at",
                    "_updatedAt" => "c.updated_at",
                    _ => return None,
                },
                _ => return None,
            };
            sql.push_str(column);
            if key.direction == Direction::Desc {
                sql.push_str(" DESC");
            }
            sql.push_str(", ");
        }
        Some(sql)
    }

    fn rids(&self, sql: &str, binds: &[Bind]) -> Result<Vec<i64>, ReadError> {
        host::open(sql, 1, binds)?
            .map(|row| Ok(host::take(&mut row?)?.int()?))
            .collect()
    }

    /// The document as this view presents it.
    fn present(&self, mut row: Row) -> Result<Value, ReadError> {
        let id = host::take(&mut row)?.text()?;
        let body = host::take(&mut row)?.bytes()?;
        let doc = parse(&body).map_err(|e| ReadError::Corrupt(id.clone(), e))?;
        check_memory()?;
        if !matches!(self.view.shape, Shape::Overlay(_)) {
            return Ok(doc);
        }
        let Value::Object(mut attributes) = doc else {
            return Err(ReadError::Corrupt(id, "not an object".to_owned()));
        };
        let object = Arc::make_mut(&mut attributes);
        object.insert(key("_id"), Value::string(base_of(&id)));
        object.insert(key("_originalId"), Value::string(id));
        Ok(Value::Object(attributes))
    }

    /// Lookup of presented ids (each `->`).
    fn lookup(&self, ids: &[&str]) -> Result<Vec<Option<Value>>, ReadError> {
        if let Some(plan) = &self.plan {
            plan.borrow_mut().followed += ids.len() as u64;
        }
        let mut found: HashMap<String, Value> = HashMap::with_capacity(ids.len());
        // Ids are capped well under the statement's bind size per chunk.
        for chunk in ids.chunks(200) {
            let mut binds = Vec::new();
            let visible = self.view.visible(&mut binds);
            let list = serde_json::to_string(chunk).unwrap_or_default();
            let list = push(&mut binds, list.into());
            let sql = format!(
                "SELECT c.id, CAST(c.body AS BLOB) FROM documents c WHERE {} IN \
                 (SELECT value FROM json_each({list})) AND {visible}",
                self.view.presented()
            );
            for row in host::open(&sql, 2, &binds)? {
                let doc = self.present(row?)?;
                let id = doc
                    .as_object()
                    .and_then(|o| o.get("_id"))
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                found.insert(id, doc);
            }
        }
        Ok(ids.iter().map(|id| found.get(*id).cloned()).collect())
    }
}

/// The published id of a document id.
pub fn base_of(id: &str) -> &str {
    if let Some(base) = id.strip_prefix("drafts.") {
        return base;
    }
    id.strip_prefix("versions.")
        .and_then(|rest| rest.split_once('.'))
        .map_or(id, |(_, base)| base)
}

/// An `order()` key that is an array or object sorts like null, so its
/// content need not be kept.
fn scalar_only(value: Value) -> Value {
    match value {
        Value::Array(_) | Value::Object(_) => Value::Null,
        scalar => scalar,
    }
}

pub fn check_memory() -> Result<(), ReadError> {
    if crate::alloc::live() > MAX_LIVE_BYTES {
        return Err(ReadError::TooLarge);
    }
    Ok(())
}

/// The bodies of `rids`, in that order, read in chunks that grow while the
/// evaluator keeps asking.
struct Bodies<'a> {
    source: &'a DbSource,
    rids: std::vec::IntoIter<i64>,
    ready: std::vec::IntoIter<Value>,
    chunk: usize,
    step: Option<usize>,
}

impl Bodies<'_> {
    fn fill(&mut self) -> Result<(), ReadError> {
        let rids: Vec<i64> = self.rids.by_ref().take(self.chunk).collect();
        self.chunk = (self.chunk * 2).min(128);
        if rids.is_empty() {
            return Ok(());
        }
        let list = serde_json::to_string(&rids).unwrap_or_default();
        let sql = "SELECT d.rid, d.id, CAST(d.body AS BLOB) FROM json_each(?1) j \
                   CROSS JOIN documents d ON d.rid = j.value";
        let mut found: HashMap<i64, Value> = HashMap::with_capacity(rids.len());
        for row in host::open(sql, 3, &[list.into()])? {
            let mut row = row?;
            let rid = host::take(&mut row)?.int()?;
            found.insert(rid, self.source.present(row)?);
        }
        if let (Some(plan), Some(step)) = (&self.source.plan, self.step) {
            plan.borrow_mut().read(step, found.len());
        }
        let docs: Vec<Value> = rids.iter().filter_map(|rid| found.remove(rid)).collect();
        self.ready = docs.into_iter();
        Ok(())
    }
}

impl Iterator for Bodies<'_> {
    type Item = Result<Value, SourceError>;

    fn next(&mut self) -> Option<Self::Item> {
        if let Some(doc) = self.ready.next() {
            return Some(Ok(doc));
        }
        if let Err(error) = self.fill() {
            self.rids = Vec::new().into_iter();
            return Some(Err(SourceError::new(error)));
        }
        self.ready.next().map(Ok)
    }
}

impl DocumentSource for DbSource {
    fn scan(&self, request: &ScanRequest) -> Result<Scan<'_>, SourceError> {
        let candidates = self.candidates(request).map_err(SourceError::new)?;
        Ok(Scan {
            docs: Box::new(Bodies {
                source: self,
                rids: candidates.rids.into_iter(),
                ready: Vec::new().into_iter(),
                chunk: 16,
                step: candidates.step,
            }),
            guarantee: candidates.guarantee,
        })
    }

    fn get(&self, ids: &[&str]) -> Result<Vec<Option<Value>>, SourceError> {
        self.lookup(ids).map_err(SourceError::new)
    }

    fn get_one(&self, id: &str) -> Result<Option<Value>, SourceError> {
        self.follow(id).map_err(SourceError::new)
    }

    fn has_indexes(&self) -> bool {
        !self.reference
    }

    fn count(&self, request: &ScanRequest) -> Result<Option<u64>, SourceError> {
        if self.reference {
            return Ok(None);
        }
        let mut binds = Vec::new();
        let visible = self.view.visible(&mut binds);
        let Pushed::Exact { sql, .. } = push_all(&request.constraints, &self.view, &mut binds)
        else {
            return Ok(None);
        };
        let sql = format!("SELECT count(*) FROM documents c WHERE {visible} AND {sql}");
        let count = self.rids(&sql, &binds).map_err(SourceError::new)?;
        self.ran(plan::COUNT, || self.facts(request, true, None, None), &sql, &binds, 0);
        Ok(count.first().and_then(|n| u64::try_from(*n).ok()))
    }

    fn is_crowded(&self) -> bool {
        crate::alloc::live() > MAX_LIVE_BYTES / 3
    }
}
