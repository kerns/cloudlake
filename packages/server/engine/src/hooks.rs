//! Webhooks: which of them the last commit concerns, and the JSON each one
//! sends. As Sanity documents it: `rule.filter` and `rule.projection` are
//! read with the changed document as `@` (after the change; for a delete,
//! before it), with `before()`, `after()` and `delta::…`. Without a
//! projection the whole document is sent.

use liberty_core::{DocumentId, DocumentVariant, QueryLimits};
use liberty_groq::{EvalContext, Mode, Value as GroqValue, evaluate_at};
use serde::Deserialize;

use crate::events::Change;
use crate::fail::{Fail, query_error};
use crate::json::{Obj, array};
use crate::query::{Caller, compile};
use crate::source::DbSource;
use crate::sql::{Shape, View};

/// The largest body sent.
const MAX_BODY: u64 = 1 << 20;
/// A rule runs while an editor waits for the answer, so it may do far less
/// than a query.
const MAX_STEPS: u64 = 5_000_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hook {
    pub id: String,
    /// `create`, `update`, `delete`.
    pub on: Vec<String>,
    #[serde(default)]
    pub filter: Option<String>,
    #[serde(default)]
    pub projection: Option<String>,
    #[serde(default)]
    pub include_drafts: bool,
    #[serde(default)]
    pub include_all_versions: bool,
    /// The API version of the rule, the project, the dataset and the time.
    #[serde(flatten)]
    pub caller: Caller,
}

fn written(text: Option<&String>) -> Option<&str> {
    text.map(|text| text.trim()).filter(|text| !text.is_empty())
}

impl Hook {
    fn context(&self) -> EvalContext {
        let mut cx = self.caller.context(liberty_groq::Params::default());
        cx.limits = QueryLimits {
            max_steps: MAX_STEPS,
            ..cx.limits
        };
        cx
    }

    /// Whether changes of `id` concern it at all.
    fn covers(&self, id: &str) -> bool {
        // Releases and other records of the server's own.
        if id.starts_with("_.") {
            return false;
        }
        match id.parse::<DocumentId>().map(|id| id.variant().clone()) {
            Ok(DocumentVariant::Draft) => self.include_drafts,
            Ok(DocumentVariant::Version(_)) => self.include_all_versions,
            _ => true,
        }
    }

    /// The body to send for `change`, or none when the filter says no.
    fn body(&self, change: &Change) -> Result<Option<String>, Fail> {
        let before = change.before.as_ref().map(GroqValue::from);
        let after = change.after.as_ref().map(GroqValue::from);
        let Some(document) = after.clone().or_else(|| before.clone()) else {
            return Ok(None);
        };
        let mut cx = self.context();
        cx.before = before;
        cx.after = after;
        let others = DbSource::new(
            View {
                shape: Shape::Raw,
                public_only: false,
                nothing: false,
            },
            false,
            false,
        );
        if let Some(filter) = written(self.filter.as_ref()) {
            let query = compile(filter, Mode::Delta, &self.caller, &cx)?;
            let passes = evaluate_at(&query, &others, &cx, &document)
                .map_err(|error| query_error(error, filter))?;
            if passes != GroqValue::Bool(true) {
                return Ok(None);
            }
        }
        let projection = written(self.projection.as_ref()).unwrap_or("@");
        let failed = |error| query_error(error, projection);
        let query = compile(projection, Mode::Delta, &self.caller, &cx)?;
        let value = evaluate_at(&query, &others, &cx, &document).map_err(failed)?;
        let bytes = value.to_json_bytes(MAX_BODY, None).map_err(failed)?;
        String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| Fail::internal("a webhook's body is not text"))
    }
}

/// Refuses a rule that does not compile, before it is saved.
pub fn check(hook: &Hook) -> Result<(), Fail> {
    let cx = hook.context();
    for text in [&hook.filter, &hook.projection] {
        if let Some(text) = written(text.as_ref()) {
            compile(text, Mode::Delta, &hook.caller, &cx)?;
        }
    }
    Ok(())
}

/// What `changes` make each of `hooks` send: `[{"hook", "document",
/// "operation", "transaction", "time", "payload"}]`, with `error` instead of
/// `payload` for a rule that failed.
pub fn messages(hooks: &[Hook], changes: &[Change]) -> String {
    let mut out = Vec::new();
    for change in changes {
        let operation = match (&change.before, &change.after) {
            (None, Some(_)) => "create",
            (Some(_), Some(_)) => "update",
            (Some(_), None) => "delete",
            (None, None) => continue,
        };
        for hook in hooks {
            if !hook.on.iter().any(|on| on == operation) || !hook.covers(&change.id) {
                continue;
            }
            let message = Obj::new()
                .str("hook", &hook.id)
                .str("document", &change.id)
                .str("operation", operation)
                .str("transaction", &change.txid)
                .str("time", &change.time);
            out.push(match hook.body(change) {
                Ok(None) => continue,
                Ok(Some(body)) => message.str("payload", &body).end(),
                Err(fail) => message.raw("error", &fail.body).end(),
            });
        }
    }
    array(out)
}
