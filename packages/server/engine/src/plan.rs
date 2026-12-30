//! The answer to `explain`: what a query made this engine do, in words of our
//! own. Written while the query runs, because the scans a query needs are
//! only known then. It holds no values, neither parameters nor content.

use std::collections::HashMap;

use liberty_groq::{AttrPath, CompareOp, Constraint, Direction, OrderKey};

use crate::host::{self, Bind};

/// Different scans described; a query can make thousands, mostly alike.
const MOST_STEPS: usize = 30;

/// What is the same each time a scan runs.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Step {
    pub title: &'static str,
    /// "Filter", "Order" and so on, with what is said of each.
    pub facts: Vec<(&'static str, String)>,
    pub sql: String,
}

#[derive(Debug)]
struct Done {
    step: Step,
    /// How SQLite reads its tables, in SQLite's words.
    sqlite: Vec<String>,
    runs: u64,
    rows: u64,
    read: u64,
}

#[derive(Debug, Default)]
pub struct Plan {
    known: HashMap<Step, usize>,
    done: Vec<Done>,
    /// Scans that are not described.
    more: u64,
    pub followed: u64,
}

impl Plan {
    /// One run of `step`, which found `rows`. The answer names it for `read`.
    pub fn ran(&mut self, step: Step, binds: &[Bind], rows: usize) -> Option<usize> {
        let at = match self.known.get(&step) {
            Some(at) => *at,
            None if self.done.len() == MOST_STEPS => {
                self.more += 1;
                return None;
            }
            None => {
                self.known.insert(step.clone(), self.done.len());
                self.done.push(Done {
                    sqlite: if step.sql.is_empty() { Vec::new() } else { sqlite(&step.sql, binds) },
                    step,
                    runs: 0,
                    rows: 0,
                    read: 0,
                });
                self.done.len() - 1
            }
        };
        self.done[at].runs += 1;
        self.done[at].rows += rows as u64;
        Some(at)
    }

    /// Whole documents read for a step.
    pub fn read(&mut self, at: usize, documents: usize) {
        self.done[at].read += documents as u64;
    }

    pub fn text(&self) -> String {
        let mut out = String::from(
            "Cloudlake's query plan, made by running the query. Its wording can change.\n",
        );
        for (n, done) in self.done.iter().enumerate() {
            let times = if done.runs == 1 {
                String::new()
            } else {
                format!(", run {} times", done.runs)
            };
            out.push_str(&format!("\n{}. {}{times}\n", n + 1, done.step.title));
            for line in &done.sqlite {
                out.push_str(&format!("   SQLite: {line}\n"));
            }
            for (name, said) in &done.step.facts {
                out.push_str(&format!("   {name}: {said}\n"));
            }
            out.push_str(&match done.step.title {
                COUNT => "   Documents read: none, SQLite counts them\n".to_owned(),
                INDEX => format!("   Rows in the index: {}\n", done.rows),
                _ => format!("   Documents read: {} of {} found\n", done.read, done.rows),
            });
        }
        if self.done.is_empty() {
            out.push_str("\nNo scan of the dataset.\n");
        }
        if self.more > 0 {
            out.push_str(&format!("\nAnd {} more scans, not described.\n", self.more));
        }
        if self.followed > 0 {
            out.push_str(&format!("\nReferences followed: {}\n", self.followed));
        }
        out.push_str(
            "\nNot listed: sorting by a computed value, scoring, slicing and projecting after the documents were read.",
        );
        out
    }
}

pub const SCAN: &str = "Scan";
pub const COUNT: &str = "Count";
pub const INDEX: &str = "Index built for this query, for a filter that kept coming back";
pub const LOOKUP: &str = "Lookup in the index built for this query";

/// How SQLite goes about `sql`. Nothing when it does not say.
fn sqlite(sql: &str, binds: &[Bind]) -> Vec<String> {
    let Ok(rows) = host::open(&format!("EXPLAIN QUERY PLAN {sql}"), 4, binds) else {
        return Vec::new();
    };
    rows.filter_map(|row| row.ok()?.next_back()?.text().ok())
        .map(|line| {
            // With an index too: it only gives the order then.
            if line == "SCAN c" || line.starts_with("SCAN c ") {
                format!("{line} (goes through every document)")
            } else {
                line
            }
        })
        .collect()
}

fn path(path: &AttrPath) -> String {
    let keys: Vec<&str> = path.keys().iter().map(|key| key.as_str()).collect();
    keys.join(".")
}

/// Conditions without their values.
pub fn conditions<'a>(parts: impl IntoIterator<Item = &'a Constraint>, between: &str) -> String {
    let parts: Vec<String> = parts.into_iter().map(condition).collect();
    parts.join(between)
}

fn condition(constraint: &Constraint) -> String {
    match constraint {
        Constraint::TypeIn(_) => "_type".to_owned(),
        Constraint::IdIn(_) => "_id".to_owned(),
        Constraint::IdMatches(_) => "_id in path()".to_owned(),
        Constraint::Defined(at) => format!("defined({})", path(at)),
        Constraint::References(_) => "references()".to_owned(),
        Constraint::Compare { path: at, op, .. } => {
            let op = match op {
                CompareOp::Eq => "==",
                CompareOp::NotEq => "!=",
                CompareOp::Lt => "<",
                CompareOp::LtEq => "<=",
                CompareOp::Gt => ">",
                CompareOp::GtEq => ">=",
            };
            format!("{} {op}", path(at))
        }
        Constraint::Not(inner) => format!("!({})", condition(inner)),
        Constraint::And(parts) => format!("({})", conditions(parts, " && ")),
        Constraint::Or(parts) => format!("({})", conditions(parts, " || ")),
    }
}

pub fn order(keys: &[OrderKey]) -> String {
    let keys: Vec<String> = keys
        .iter()
        .map(|key| {
            let down = if key.direction == Direction::Desc { " desc" } else { "" };
            format!("{}{down}", path(&key.path))
        })
        .collect();
    keys.join(", ")
}
