//! `ScanRequest` constraints as SQLite predicates over the candidate row
//! `c`. The rule: a predicate may keep documents the constraint rejects,
//! but never drops one it accepts. `Exact` predicates do neither, which lets
//! a slice be pushed down too. Modelled on Liberty's
//! `liberty-store/src/pushdown/constraint_sql.rs` (MIT).

use std::sync::Arc;

use liberty_core::{DocumentVariant, Perspective, PerspectiveLayer};
use liberty_groq::{AttrPath, CompareOp, Constraint, PathPattern, Scalar};

use crate::host::Bind;

/// Which stored rows a query sees, and under which ids.
#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Raw,
    Published,
    /// One winner per base id; the variants it reads, best first.
    Overlay(Vec<String>),
}

#[derive(Clone, Debug)]
pub struct View {
    pub shape: Shape,
    /// Anonymous: only ids without a dot exist.
    pub public_only: bool,
    /// A caller without access: no document exists.
    pub nothing: bool,
}

impl View {
    pub fn new(perspective: &Perspective, public_only: bool) -> Self {
        let layers: &[PerspectiveLayer] = match perspective {
            Perspective::Raw => &[],
            Perspective::Published => &[],
            Perspective::Drafts => &[PerspectiveLayer::Drafts],
            Perspective::Stack(stack) => stack.layers(),
        };
        let shape = match perspective {
            Perspective::Raw => Shape::Raw,
            Perspective::Published => Shape::Published,
            Perspective::Drafts | Perspective::Stack(_) => {
                let mut variants: Vec<String> = Vec::new();
                for name in layers
                    .iter()
                    .map(|layer| match layer {
                        PerspectiveLayer::Release(release) => release.as_str().to_owned(),
                        PerspectiveLayer::Drafts => "drafts".to_owned(),
                        PerspectiveLayer::Published => String::new(),
                    })
                    .chain([String::new()])
                {
                    if !variants.contains(&name) {
                        variants.push(name);
                    }
                }
                // No draft or version is visible to an anonymous caller, so
                // none may hide a published document either.
                if public_only {
                    variants = vec![String::new()];
                }
                Shape::Overlay(variants)
            }
        };
        Self {
            shape,
            public_only,
            nothing: false,
        }
    }

    /// The column that holds the `_id` a query sees.
    pub fn presented(&self) -> &'static str {
        match self.shape {
            Shape::Overlay(_) => "c.base",
            Shape::Raw | Shape::Published => "c.id",
        }
    }

    /// Which rows exist at all for this view.
    pub fn visible(&self, binds: &mut Vec<Bind>) -> String {
        let mut parts = Vec::new();
        if self.nothing {
            parts.push("0".to_owned());
        }
        if self.public_only {
            parts.push("c.pub = 1".to_owned());
        }
        match &self.shape {
            Shape::Raw => {}
            Shape::Published => parts.push("c.variant = ''".to_owned()),
            Shape::Overlay(variants) => {
                parts.push(match variants.as_slice() {
                    [only] if only.is_empty() => "c.variant = ''".to_owned(),
                    [first, second] if first == "drafts" && second.is_empty() => {
                        "c.variant IN ('drafts', '') AND (c.variant = 'drafts' OR NOT EXISTS \
                         (SELECT 1 FROM documents p WHERE p.id = 'drafts.' || c.base))"
                            .to_owned()
                    }
                    many => {
                        let list = serde_json::to_string(many).unwrap_or_default();
                        let list = push(binds, list.into());
                        format!(
                            "c.variant IN (SELECT value FROM json_each({list})) AND NOT EXISTS \
                             (SELECT 1 FROM documents p, json_each({list}) pr, json_each({list}) cr \
                              WHERE p.base = c.base AND pr.value = p.variant \
                              AND cr.value = c.variant AND pr.key < cr.key)"
                        )
                    }
                });
                parts.push("c.gone = 0".to_owned());
            }
        }
        if parts.is_empty() {
            "1".to_owned()
        } else {
            parts.join(" AND ")
        }
    }

    /// The operand `path` reads, or `None` when SQL cannot stand for it.
    pub fn operand(&self, path: &AttrPath) -> Option<Operand> {
        let keys = path.keys();
        if let [only] = keys {
            match only.as_str() {
                "_id" => return Some(Operand::Text(self.presented())),
                "_type" => return Some(Operand::Text("c.type")),
                "_rev" => return Some(Operand::Text("c.rev")),
                "_createdAt" => return Some(Operand::Text("c.created_at")),
                "_updatedAt" => return Some(Operand::Text("c.updated_at")),
                "_originalId" => return None,
                _ => {}
            }
        }
        let mut json = String::from("$");
        for key in keys {
            let key = key.as_str();
            json.push('.');
            if !key.is_empty() && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                // Unquoted, as the expression indexes are written.
                json.push_str(key);
                continue;
            }
            // SQLite compares a label with the stored text, so one the
            // serializer escapes would never match.
            if key.is_empty() || key.chars().any(|c| c.is_control() || matches!(c, '"' | '\\' | '\'')) {
                return None;
            }
            json.push('"');
            json.push_str(key);
            json.push('"');
        }
        Some(Operand::Json(json))
    }
}

/// A system attribute's column (never null text), or a JSON path.
pub enum Operand {
    Text(&'static str),
    Json(String),
}

impl Operand {
    fn kind(&self) -> String {
        match self {
            Self::Text(_) => "'text'".to_owned(),
            Self::Json(path) => format!("json_type(c.body, '{path}')"),
        }
    }
    fn value(&self) -> String {
        match self {
            Self::Text(column) => (*column).to_owned(),
            Self::Json(path) => format!("json_extract(c.body, '{path}')"),
        }
    }
    /// The value as JSON text (`NULL` when missing).
    pub fn json(&self) -> String {
        match self {
            Self::Text(column) => format!("json_quote({column})"),
            Self::Json(path) => format!("c.body -> '{path}'"),
        }
    }
}

pub fn push(binds: &mut Vec<Bind>, bind: Bind) -> String {
    if let Some(at) = binds.iter().position(|known| *known == bind) {
        return format!("?{}", at + 1);
    }
    binds.push(bind);
    format!("?{}", binds.len())
}

#[derive(Debug, Clone, PartialEq)]
pub enum Pushed {
    /// True exactly when the constraint is. `two_valued`: the constraint is
    /// never null, so it may be negated.
    Exact { sql: String, two_valued: bool },
    /// Implied by the constraint (`None`: nothing).
    Superset(Option<String>),
}

const NOTHING: Pushed = Pushed::Superset(None);

fn exact(sql: impl Into<String>) -> Pushed {
    Pushed::Exact {
        sql: sql.into(),
        two_valued: true,
    }
}

/// A conjunction.
pub fn push_all(parts: &[Constraint], view: &View, binds: &mut Vec<Bind>) -> Pushed {
    let mut sql = Vec::new();
    let (mut is_exact, mut both) = (true, true);
    // SQLite has no statistics here and may take the type index over a far
    // narrower one. `+` keeps a column from being used as an index.
    let narrow = parts.iter().any(narrows);
    for part in parts {
        let pushed = match part {
            Constraint::TypeIn(names) if narrow => member("+c.type", names, binds),
            Constraint::Compare { path, op: CompareOp::Eq, value: Scalar::String(name) }
                if narrow && matches!(view.operand(path), Some(Operand::Text("c.type"))) =>
            {
                exact(format!("+c.type = {}", push(binds, name.as_ref().into())))
            }
            _ => push_one(part, view, binds),
        };
        match pushed {
            Pushed::Exact {
                sql: s,
                two_valued,
            } => {
                sql.push(s);
                both &= two_valued;
            }
            Pushed::Superset(s) => {
                is_exact = false;
                sql.extend(s);
            }
        }
    }
    let joined = (!sql.is_empty()).then(|| format!("({})", sql.join(" AND ")));
    if is_exact {
        Pushed::Exact {
            sql: joined.unwrap_or_else(|| "1".to_owned()),
            two_valued: both,
        }
    } else {
        Pushed::Superset(joined)
    }
}

/// Whether SQL says anything about `constraint`.
pub fn pushes(constraint: &Constraint, view: &View) -> bool {
    push_one(constraint, view, &mut Vec::new()) != NOTHING
}

/// Whether an index finds few documents for `constraint`.
fn narrows(constraint: &Constraint) -> bool {
    match constraint {
        Constraint::IdIn(_) | Constraint::References(_) => true,
        Constraint::Compare { path, op, value } => {
            reference_to(path, *op, value).is_some()
                || (*op == CompareOp::Eq
                    && matches!(value, Scalar::String(_))
                    && match path.keys() {
                        [id] => id.as_str() == "_id",
                        [slug, current] => slug.as_str() == "slug" && current.as_str() == "current",
                        _ => false,
                    })
        }
        _ => false,
    }
}

/// One constraint. A dropped one leaves no bind behind: SQLite refuses a
/// statement with more values than placeholders.
fn push_one(constraint: &Constraint, view: &View, binds: &mut Vec<Bind>) -> Pushed {
    let before = binds.len();
    let pushed = translate(constraint, view, binds);
    if pushed == NOTHING {
        binds.truncate(before);
    }
    pushed
}

fn translate(constraint: &Constraint, view: &View, binds: &mut Vec<Bind>) -> Pushed {
    match constraint {
        Constraint::TypeIn(names) => member("c.type", names, binds),
        Constraint::IdIn(ids) => member(view.presented(), ids, binds),
        Constraint::IdMatches(pattern) => id_matches(view.presented(), pattern, binds),
        Constraint::Defined(path) => match view.operand(path) {
            Some(Operand::Text(_)) => exact("1"),
            Some(operand) => exact(format!("COALESCE({}, 'null') <> 'null'", operand.kind())),
            None => NOTHING,
        },
        Constraint::Compare { path, op, value } => match view.operand(path) {
            Some(operand) => {
                let pushed = compare(&operand, *op, value, binds);
                match (reference_to(path, *op, value), pushed) {
                    // Every `_ref` is in `refs`, which has an index.
                    (Some(id), Pushed::Exact { sql, two_valued }) => Pushed::Exact {
                        sql: format!(
                            "({sql} AND c.rid IN (SELECT src FROM refs WHERE ref = {}))",
                            push(binds, id.into())
                        ),
                        two_valued,
                    },
                    (_, pushed) => pushed,
                }
            }
            None => NOTHING,
        },
        Constraint::References(ids) => {
            let list = list(ids, binds);
            Pushed::Superset(Some(format!(
                "c.rid IN (SELECT src FROM refs WHERE ref IN {list})"
            )))
        }
        Constraint::And(parts) => push_all(parts, view, binds),
        Constraint::Or(parts) => {
            let mut sql = Vec::with_capacity(parts.len());
            let (mut is_exact, mut both) = (true, true);
            for part in parts {
                match push_one(part, view, binds) {
                    Pushed::Exact {
                        sql: s,
                        two_valued,
                    } => {
                        sql.push(s);
                        both &= two_valued;
                    }
                    Pushed::Superset(Some(s)) => {
                        is_exact = false;
                        sql.push(s);
                    }
                    Pushed::Superset(None) => return NOTHING,
                }
            }
            if sql.is_empty() {
                return exact("0");
            }
            let sql = format!("({})", sql.join(" OR "));
            if is_exact {
                Pushed::Exact {
                    sql,
                    two_valued: both,
                }
            } else {
                Pushed::Superset(Some(sql))
            }
        }
        Constraint::Not(inner) => match push_one(inner, view, binds) {
            Pushed::Exact {
                sql,
                two_valued: true,
            } => exact(format!("(({sql}) IS NOT TRUE)")),
            _ => NOTHING,
        },
    }
}

/// The id in `path._ref == "id"`.
pub fn reference_to<'a>(path: &AttrPath, op: CompareOp, value: &'a Scalar) -> Option<&'a str> {
    match value {
        Scalar::String(id)
            if op == CompareOp::Eq && path.keys().last().is_some_and(|key| key.as_str() == "_ref") =>
        {
            Some(id)
        }
        _ => None,
    }
}

/// `(…)` for `IN`, one bind however many values (D1 and Durable Objects
/// allow 100 per statement).
fn list(values: &[Arc<str>], binds: &mut Vec<Bind>) -> String {
    if let [one] = values {
        return format!("({})", push(binds, one.as_ref().into()));
    }
    let values: Vec<&str> = values.iter().map(AsRef::as_ref).collect();
    let json = serde_json::to_string(&values).unwrap_or_default();
    format!("(SELECT value FROM json_each({}))", push(binds, json.into()))
}

fn member(column: &str, values: &[Arc<str>], binds: &mut Vec<Bind>) -> Pushed {
    if values.is_empty() {
        return exact("0");
    }
    exact(format!("{column} IN {}", list(values, binds)))
}

fn compare(operand: &Operand, op: CompareOp, value: &Scalar, binds: &mut Vec<Bind>) -> Pushed {
    let (kind, column) = (operand.kind(), operand.value());
    let is_text = matches!(operand, Operand::Text(_));
    let symbol = match op {
        CompareOp::Eq => "=",
        CompareOp::NotEq => "<>",
        CompareOp::Lt => "<",
        CompareOp::LtEq => "<=",
        CompareOp::Gt => ">",
        CompareOp::GtEq => ">=",
    };
    match (value, op) {
        (Scalar::String(s), CompareOp::Eq) => {
            let bind = push(binds, s.as_ref().into());
            if is_text {
                exact(format!("{column} = {bind}"))
            } else {
                exact(format!("({column} = {bind} AND {kind} = 'text')"))
            }
        }
        (Scalar::String(s), CompareOp::NotEq) => {
            let bind = push(binds, s.as_ref().into());
            if is_text {
                exact(format!("{column} <> {bind}"))
            } else {
                exact(format!("({kind} IS NOT 'text' OR {column} <> {bind})"))
            }
        }
        (Scalar::String(s), _) => {
            // GROQ orders strings by UTF-16 code units, SQLite by UTF-8
            // bytes. They agree unless the bound has a character at or above
            // U+E000.
            if !liberty_value::bytes_sort_like_utf16(s) {
                return NOTHING;
            }
            let bind = push(binds, s.as_ref().into());
            let sql = if is_text {
                format!("{column} {symbol} {bind}")
            } else {
                format!("({kind} = 'text' AND {column} {symbol} {bind})")
            };
            Pushed::Exact {
                sql,
                two_valued: false,
            }
        }
        // SQLite reads a decimal with up to one unit of rounding error, so a
        // number is matched with a margin and the engine decides.
        (Scalar::Number(n), _) if !is_text && n.is_finite() => {
            let margin = n.abs() * 1e-12;
            let (low, high) = (
                Bind::Num(n - margin),
                Bind::Num(n + margin),
            );
            let numeric = format!("{kind} IN ('integer', 'real')");
            let sql = match op {
                CompareOp::Eq => {
                    let (low, high) = (push(binds, low), push(binds, high));
                    format!("{column} BETWEEN {low} AND {high}")
                }
                CompareOp::NotEq => return NOTHING,
                CompareOp::Lt | CompareOp::LtEq => format!("{column} <= {}", push(binds, high)),
                CompareOp::Gt | CompareOp::GtEq => format!("{column} >= {}", push(binds, low)),
            };
            Pushed::Superset(Some(format!("({numeric} AND {sql})")))
        }
        (Scalar::Bool(b), CompareOp::Eq) if !is_text => exact(format!("{kind} IS '{b}'")),
        (Scalar::Bool(b), CompareOp::NotEq) if !is_text => exact(format!("{kind} IS NOT '{b}'")),
        (Scalar::Null, CompareOp::Eq) if !is_text => {
            exact(format!("COALESCE({kind}, 'null') = 'null'"))
        }
        (Scalar::Null, CompareOp::NotEq) if !is_text => {
            exact(format!("COALESCE({kind}, 'null') <> 'null'"))
        }
        // A system column always holds text, which equals nothing else and
        // compares with nothing else.
        (_, CompareOp::Eq) if is_text => exact("0"),
        (_, CompareOp::NotEq) if is_text => exact("1"),
        _ if is_text => Pushed::Superset(Some("0".to_owned())),
        _ => NOTHING,
    }
}

/// `_id in path(…)`. Document ids hold only letters, digits, `.`, `_` and
/// `-` and no empty segment, so a wildcard at the end is a range plus a
/// check that no segment starts with `-` (such a segment matches no
/// wildcard). A wildcard elsewhere is only narrowed by its prefix.
fn id_matches(column: &str, pattern: &PathPattern, binds: &mut Vec<Bind>) -> Pushed {
    let text = pattern.as_str();
    let parts: Vec<&str> = text.split('.').collect();
    let literals = parts.iter().take_while(|part| !part.contains('*')).count();
    if literals == parts.len() {
        if !pattern.matches(text) {
            return exact("0");
        }
        return exact(format!("{column} = {}", push(binds, text.into())));
    }
    let prefix = parts[..literals].join(".");
    let mut sql = Vec::new();
    if literals > 0 {
        let low = push(binds, format!("{prefix}.").into());
        let high = push(binds, format!("{prefix}/").into());
        sql.push(format!("{column} >= {low} AND {column} < {high}"));
    }
    let rest = if literals == 0 { 1 } else { prefix.len() + 2 };
    match parts[literals..] {
        ["*"] => {
            sql.push(format!("instr(substr({column}, {rest}), '.') = 0"));
            sql.push(format!("substr({column}, {rest}, 1) <> '-'"));
            exact(format!("({})", sql.join(" AND ")))
        }
        ["**"] => {
            sql.push(format!("substr({column}, {rest}) NOT GLOB '*.-*'"));
            sql.push(format!("substr({column}, {rest}, 1) <> '-'"));
            exact(format!("({})", sql.join(" AND ")))
        }
        _ => Pushed::Superset((!sql.is_empty()).then(|| format!("({})", sql.join(" AND ")))),
    }
}

/// The name `documents.variant` gives a variant.
pub fn variant_name(variant: &DocumentVariant) -> &str {
    match variant {
        DocumentVariant::Published => "",
        DocumentVariant::Draft => "drafts",
        DocumentVariant::Version(release) => release.as_str(),
    }
}
