//! Stored JSON text straight to a GROQ value, in one pass. Adapted from
//! Liberty's `liberty-store/src/perspective/parse.rs` (MIT).

use std::fmt;

use liberty_groq::{Key, Object, Value};
use serde::de::{Deserialize, Deserializer, Error as _, MapAccess, SeqAccess, Visitor};

pub fn parse(json: &[u8]) -> Result<Value, String> {
    serde_json::from_slice::<Parsed>(json)
        .map(|parsed| parsed.0)
        .map_err(|error| error.to_string())
}

const NAMES: [&str; 15] = [
    "_id", "_originalId", "_type", "_rev", "_createdAt", "_updatedAt", "_key", "_ref", "_weak",
    "asset", "children", "markDefs", "marks", "style", "text",
];

thread_local! { static SHARED: [Key; NAMES.len()] = NAMES.map(Key::from); }

/// The key for `name`: nearly every document repeats the names above, so
/// those are shared instead of allocated again.
pub fn key(name: &str) -> Key {
    SHARED
        .with(|keys| keys.iter().find(|key| key.as_str() == name).cloned())
        .unwrap_or_else(|| Key::from(name))
}

struct Parsed(Value);

impl<'de> Deserialize<'de> for Parsed {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(ValueVisitor)
    }
}

struct ParsedKey(Key);

impl<'de> Deserialize<'de> for ParsedKey {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct KeyVisitor;
        impl Visitor<'_> for KeyVisitor {
            type Value = ParsedKey;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("an object key")
            }
            fn visit_str<E>(self, s: &str) -> Result<ParsedKey, E> {
                Ok(ParsedKey(key(s)))
            }
        }
        deserializer.deserialize_str(KeyVisitor)
    }
}

struct ValueVisitor;

impl<'de> Visitor<'de> for ValueVisitor {
    type Value = Parsed;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a JSON value")
    }
    fn visit_unit<E>(self) -> Result<Parsed, E> {
        Ok(Parsed(Value::Null))
    }
    fn visit_bool<E>(self, b: bool) -> Result<Parsed, E> {
        Ok(Parsed(Value::Bool(b)))
    }
    #[allow(clippy::cast_precision_loss)]
    fn visit_i64<E>(self, n: i64) -> Result<Parsed, E> {
        Ok(Parsed(Value::number(n as f64)))
    }
    #[allow(clippy::cast_precision_loss)]
    fn visit_u64<E>(self, n: u64) -> Result<Parsed, E> {
        Ok(Parsed(Value::number(n as f64)))
    }
    fn visit_f64<E: serde::de::Error>(self, n: f64) -> Result<Parsed, E> {
        if n.is_finite() {
            Ok(Parsed(Value::number(n)))
        } else {
            Err(E::custom("number out of range"))
        }
    }
    fn visit_str<E>(self, s: &str) -> Result<Parsed, E> {
        Ok(Parsed(Value::string(s)))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Parsed, A::Error> {
        let mut items = Vec::new();
        while let Some(Parsed(item)) = seq.next_element()? {
            items.push(item);
        }
        Ok(Parsed(Value::array(items)))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Parsed, A::Error> {
        let mut object = Object::with_capacity(map.size_hint().unwrap_or(8));
        while let Some(ParsedKey(key)) = map.next_key()? {
            let Parsed(value) = map
                .next_value()
                .map_err(|e| A::Error::custom(e.to_string()))?;
            object.insert(key, value);
        }
        Ok(Parsed(Value::object(object)))
    }
}
