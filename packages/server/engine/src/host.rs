//! The bridge to the Durable Object's SQLite. Every call is synchronous:
//! the Durable Object sets `globalThis.__cloudlake` to the storage of the
//! object being served before it calls into the engine.
//!
//! Rows cross in packed batches (one JS call per batch, not per value):
//! each column is a tag byte (0 null, 1 number, 2 bytes), then an `f64` or a
//! `u32` length and the bytes.

use std::cell::Cell;

use js_sys::{Array, Uint8Array};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = ["globalThis", "__cloudlake"], js_name = open, catch)]
    fn js_open(sql: &str, binds: &Array) -> Result<u32, JsValue>;
    #[wasm_bindgen(js_namespace = ["globalThis", "__cloudlake"], js_name = next, catch)]
    fn js_next(cursor: u32) -> Result<Option<Uint8Array>, JsValue>;
    #[wasm_bindgen(js_namespace = ["globalThis", "__cloudlake"], js_name = close)]
    fn js_close(cursor: u32);
    #[wasm_bindgen(js_namespace = ["globalThis", "__cloudlake"], js_name = uuid)]
    pub fn uuid() -> String;
}

/// A SQLite failure, with SQLite's message.
#[derive(Debug, thiserror::Error)]
#[error("storage: {0}")]
pub struct DbError(pub String);

impl DbError {
    fn js(error: &JsValue) -> Self {
        let text = error
            .dyn_ref::<js_sys::Error>()
            .map(|e| String::from(e.message()))
            .or_else(|| error.as_string())
            .unwrap_or_else(|| "unknown error".to_owned());
        Self(text)
    }
}

/// A bound parameter.
#[derive(Clone, Debug, PartialEq)]
pub enum Bind {
    Null,
    Num(f64),
    Text(String),
}

impl From<&str> for Bind {
    fn from(text: &str) -> Self {
        Self::Text(text.to_owned())
    }
}
impl From<String> for Bind {
    fn from(text: String) -> Self {
        Self::Text(text)
    }
}
impl From<Option<String>> for Bind {
    fn from(text: Option<String>) -> Self {
        text.map_or(Self::Null, Self::Text)
    }
}
impl From<i64> for Bind {
    #[allow(clippy::cast_precision_loss)]
    fn from(n: i64) -> Self {
        Self::Num(n as f64)
    }
}

/// One column of a row.
#[derive(Clone, Debug, PartialEq)]
pub enum Col {
    Null,
    Num(f64),
    Bytes(Vec<u8>),
}

impl Col {
    pub fn text(self) -> Result<String, DbError> {
        self.opt_text()?
            .ok_or_else(|| DbError("a text column is null".to_owned()))
    }
    pub fn opt_text(self) -> Result<Option<String>, DbError> {
        match self {
            Self::Null => Ok(None),
            Self::Bytes(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|e| DbError(e.to_string())),
            Self::Num(n) => Ok(Some(n.to_string())),
        }
    }
    pub fn bytes(self) -> Result<Vec<u8>, DbError> {
        match self {
            Self::Bytes(bytes) => Ok(bytes),
            other => Err(DbError(format!("expected bytes, found {other:?}"))),
        }
    }
    #[allow(clippy::cast_possible_truncation)]
    pub fn int(&self) -> Result<i64, DbError> {
        match self {
            Self::Num(n) => Ok(*n as i64),
            other => Err(DbError(format!("expected a number, found {other:?}"))),
        }
    }
}

pub type Row = std::vec::IntoIter<Col>;

/// The next column of a row, which every statement here knows is there.
pub fn take(row: &mut Row) -> Result<Col, DbError> {
    row.next()
        .ok_or_else(|| DbError("a row has too few columns".to_owned()))
}

/// Rows of one statement, read batch by batch.
pub struct Cursor {
    id: u32,
    columns: usize,
    batch: Vec<u8>,
    at: usize,
    done: bool,
}

pub fn open(sql: &str, columns: usize, binds: &[Bind]) -> Result<Cursor, DbError> {
    let array = Array::new();
    for bind in binds {
        array.push(&match bind {
            Bind::Null => JsValue::NULL,
            Bind::Num(n) => JsValue::from_f64(*n),
            Bind::Text(text) => JsValue::from_str(text),
        });
    }
    STATEMENTS.with(|n| n.set(n.get() + 1));
    let id = js_open(sql, &array).map_err(|e| DbError::js(&e))?;
    Ok(Cursor {
        id,
        columns,
        batch: Vec::new(),
        at: 0,
        done: false,
    })
}

thread_local! { static STATEMENTS: Cell<u32> = const { Cell::new(0) }; }

/// Statements run since the last call.
pub fn take_statements() -> u32 {
    STATEMENTS.with(|n| n.replace(0))
}

impl Cursor {
    fn row(&mut self) -> Row {
        let mut row = Vec::with_capacity(self.columns);
        for _ in 0..self.columns {
            let tag = self.batch[self.at];
            self.at += 1;
            row.push(match tag {
                1 => {
                    let mut raw = [0; 8];
                    raw.copy_from_slice(&self.batch[self.at..self.at + 8]);
                    self.at += 8;
                    Col::Num(f64::from_le_bytes(raw))
                }
                2 => {
                    let mut raw = [0; 4];
                    raw.copy_from_slice(&self.batch[self.at..self.at + 4]);
                    let len = u32::from_le_bytes(raw) as usize;
                    self.at += 4;
                    let bytes = self.batch[self.at..self.at + len].to_vec();
                    self.at += len;
                    Col::Bytes(bytes)
                }
                _ => Col::Null,
            });
        }
        row.into_iter()
    }
}

impl Iterator for Cursor {
    type Item = Result<Row, DbError>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.at >= self.batch.len() {
            if self.done {
                return None;
            }
            match js_next(self.id) {
                Ok(Some(batch)) => {
                    self.batch = batch.to_vec();
                    self.at = 0;
                    if self.batch.is_empty() {
                        self.done = true;
                        return None;
                    }
                }
                Ok(None) => {
                    self.done = true;
                    return None;
                }
                Err(error) => {
                    self.done = true;
                    return Some(Err(DbError::js(&error)));
                }
            }
        }
        Some(Ok(self.row()))
    }
}

impl Drop for Cursor {
    fn drop(&mut self) {
        js_close(self.id);
    }
}

/// Runs a statement that returns no rows.
pub fn run(sql: &str, binds: &[Bind]) -> Result<(), DbError> {
    open(sql, 0, binds)?.next().transpose().map(|_| ())
}

/// The first row, if any.
pub fn first(sql: &str, columns: usize, binds: &[Bind]) -> Result<Option<Row>, DbError> {
    open(sql, columns, binds)?.next().transpose()
}
