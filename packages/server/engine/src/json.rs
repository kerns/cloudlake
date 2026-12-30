//! Small helpers to write JSON text around values that are already JSON.

use liberty_value::write_json_string;

/// A JSON object written field by field.
pub struct Obj(String);

impl Obj {
    pub fn new() -> Self {
        Self("{".to_owned())
    }
    /// `name` with a value that is already JSON.
    pub fn raw(mut self, name: &str, json: &str) -> Self {
        if self.0.len() > 1 {
            self.0.push(',');
        }
        write_json_string(&mut self.0, name);
        self.0.push(':');
        self.0.push_str(json);
        self
    }
    pub fn str(self, name: &str, text: &str) -> Self {
        let json = quote(text);
        self.raw(name, &json)
    }
    pub fn opt_str(self, name: &str, text: Option<&str>) -> Self {
        match text {
            Some(text) => self.str(name, text),
            None => self,
        }
    }
    pub fn num(self, name: &str, n: impl std::fmt::Display) -> Self {
        self.raw(name, &n.to_string())
    }
    pub fn end(mut self) -> String {
        self.0.push('}');
        self.0
    }
}

pub fn quote(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    write_json_string(&mut out, text);
    out
}

/// A JSON array of values that are already JSON.
pub fn array<S: AsRef<str>>(items: impl IntoIterator<Item = S>) -> String {
    let mut out = "[".to_owned();
    for (at, item) in items.into_iter().enumerate() {
        if at > 0 {
            out.push(',');
        }
        out.push_str(item.as_ref());
    }
    out.push(']');
    out
}
