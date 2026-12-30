//! Errors as the HTTP answers the Content Lake gives, so `@sanity/client`
//! and Studio read them as they do the hosted API's.

use std::ops::Range;

use liberty_groq::{Error as GroqError, ParseKind, ValidationKind};
use liberty_core::ReleaseState;
use liberty_mutate::{
    ActionErrorKind, MutationErrorKind, ReleaseActionKind, ReleaseError, RevisionMismatch,
};

use crate::host::DbError;
use crate::json::{Obj, array, quote};
use crate::source::ReadError;

/// An HTTP status and a JSON body.
#[derive(Debug)]
pub struct Fail {
    pub status: u16,
    pub body: String,
}

impl Fail {
    pub fn json(&self) -> String {
        Obj::new()
            .num("status", self.status)
            .raw("body", &self.body)
            .end()
    }

    /// `{"error": {"type", "description"}}`.
    pub fn typed(status: u16, kind: &str, description: &str) -> Self {
        let error = Obj::new().str("description", description).str("type", kind);
        Self {
            status,
            body: Obj::new().raw("error", &error.end()).end(),
        }
    }

    pub fn bad_request(description: &str) -> Self {
        Self::typed(400, "httpBadRequest", description)
    }

    pub fn internal(description: &str) -> Self {
        Self::typed(500, "internalServerError", description)
    }

    /// A `mutationError` with one failed item.
    pub fn mutation(status: u16, index: Option<usize>, item: Item) -> Self {
        let mut entry = Obj::new().raw("error", &item.0.end());
        if let Some(index) = index {
            entry = entry.num("index", index);
        }
        let error = Obj::new()
            .str(
                "description",
                &format!("The mutation(s) failed: {}", item.1),
            )
            .raw("items", &array([entry.end()]))
            .str("type", "mutationError");
        Self {
            status,
            body: Obj::new().raw("error", &error.end()).end(),
        }
    }
}

/// One failed mutation: its error object and description.
pub struct Item(Obj, String);

impl Item {
    fn new(kind: &str, description: String) -> Self {
        Self(
            Obj::new().str("description", &description).str("type", kind),
            description,
        )
    }
    fn with(mut self, name: &str, value: &str) -> Self {
        self.0 = self.0.str(name, value);
        self
    }
    pub fn invalid(description: String) -> Self {
        Self::new("validationError", description)
    }
    pub fn not_found(id: &str) -> Self {
        Self::new(
            "documentNotFoundError",
            format!("The document with the ID \"{id}\" was not found"),
        )
        .with("id", id)
    }
    fn exists(id: &str) -> Self {
        Self::new(
            "documentAlreadyExistsError",
            format!("Document by ID \"{id}\" already exists"),
        )
        .with("id", id)
    }
    fn revision(id: &str, mismatch: &RevisionMismatch) -> Self {
        let expected = mismatch.expected.to_string();
        let current = mismatch.current.as_ref().map(ToString::to_string);
        let text = match &current {
            Some(current) => format!(
                "Document \"{id}\" has unexpected revision ID (\"{current}\"), expected \"{expected}\""
            ),
            None => format!("Document \"{id}\" does not exist, expected revision \"{expected}\""),
        };
        let mut item = Self::new("documentRevisionIDDoesNotMatchError", text)
            .with("id", id)
            .with("expectedRevisionID", &expected);
        if let Some(current) = current {
            item = item.with("currentRevisionID", &current);
        }
        item
    }
    /// Deleting `id` would break the strong references of `by`.
    pub fn referenced(id: &str, by: &[String]) -> Self {
        let mut item = Self::new(
            "documentHasExistingReferencesError",
            format!(
                "Document \"{id}\" cannot be deleted as there are references to it from \"{}\"",
                by.first().map_or("", String::as_str)
            ),
        )
        .with("id", id);
        item.0 = item
            .0
            .raw("referencingIDs", &array(by.iter().map(|id| quote(id))));
        item
    }
    /// `id` has a strong reference to a document that does not exist.
    pub fn dangling(id: &str, to: &str) -> Self {
        Self::new(
            "documentReferenceDoesNotExistError",
            format!("Document \"{id}\" references non-existent document \"{to}\""),
        )
        .with("id", id)
        .with("referenceID", to)
    }
}

/// One mutation could not be applied.
pub fn mutation_error(index: usize, id: Option<&str>, kind: &MutationErrorKind) -> Fail {
    let Some(id) = id else {
        return Fail::mutation(400, Some(index), Item::invalid(kind.to_string()));
    };
    let (status, item) = match kind {
        MutationErrorKind::NotFound => (404, Item::not_found(id)),
        MutationErrorKind::AlreadyExists => (409, Item::exists(id)),
        MutationErrorKind::RevisionMismatch(mismatch) => (409, Item::revision(id, mismatch)),
        MutationErrorKind::Patch(_) | MutationErrorKind::InvalidDocument(_) => {
            (400, Item::invalid(format!("Document \"{id}\": {kind}")))
        }
    };
    Fail::mutation(status, Some(index), item)
}

fn refused(status: u16, item: Item) -> Fail {
    Fail {
        status,
        body: Obj::new().raw("error", &item.0.end()).end(),
    }
}

/// One action could not be carried out.
pub fn action_error(index: usize, kind: &ActionErrorKind) -> Fail {
    match kind {
        ActionErrorKind::NotFound { id } => refused(404, Item::not_found(&id.to_string())),
        ActionErrorKind::ReplaceTargetMissing { id } => {
            refused(404, Item::not_found(&id.to_string()))
        }
        ActionErrorKind::AlreadyExists { id } => {
            Fail::mutation(409, Some(index), Item::exists(&id.to_string()))
        }
        ActionErrorKind::RevisionMismatch { id, mismatch } => {
            refused(409, Item::revision(&id.to_string(), mismatch))
        }
        ActionErrorKind::Mutation(error) => {
            let id = error.id.as_ref().map(ToString::to_string);
            mutation_error(index, id.as_deref(), &error.kind)
        }
        ActionErrorKind::CorruptStored { .. } => {
            Fail::internal(&format!("action {index}: {kind}"))
        }
        _ => Fail::bad_request(&format!("action index {index}: {kind}")),
    }
}

/// One release action could not be carried out. Adapted from Liberty's
/// `routes/data/commit/failure.rs` (MIT).
pub fn release_error(index: usize, kind: &ReleaseError) -> Fail {
    let about = |release: &str, description: &str| {
        let value = Obj::new().raw("Kind", &Obj::new().str("string_value", release).end());
        let error = Obj::new()
            .str("description", description)
            .str("type", "validationError")
            .raw("value", &value.end());
        Fail {
            status: 400,
            body: Obj::new().raw("error", &error.end()).end(),
        }
    };
    match kind {
        ReleaseError::NotFound { release } => about(
            release.as_str(),
            &format!("Release \"{release}\" was not found"),
        ),
        ReleaseError::AlreadyExists { release } => {
            let item = Item::new(
                "documentAlreadyExistsError",
                "there is already a release with that ID".to_owned(),
            );
            refused(409, item.with("id", release.as_str()))
        }
        ReleaseError::RevisionMismatch { id, mismatch } => {
            refused(409, Item::revision(&id.to_string(), mismatch))
        }
        ReleaseError::InvalidTransition {
            release,
            from,
            action,
        } => {
            // The state the hosted API names for each action.
            let to = match action {
                ReleaseActionKind::Schedule | ReleaseActionKind::Publish => {
                    ReleaseState::Scheduling.as_str()
                }
                ReleaseActionKind::Unschedule => ReleaseState::Unscheduling.as_str(),
                ReleaseActionKind::Archive => ReleaseState::Archiving.as_str(),
                ReleaseActionKind::Unarchive => ReleaseState::Unarchiving.as_str(),
                ReleaseActionKind::Delete => "deleted",
                ReleaseActionKind::Create
                | ReleaseActionKind::Edit
                | ReleaseActionKind::Import => from.as_str(),
            };
            about(
                release.as_str(),
                &format!(
                    "Release \"{release}\": is not permitted to transition from state \"{from}\" to \"{to}\""
                ),
            )
        }
        _ => Fail::bad_request(&format!("action index {index}: {kind}")),
    }
}

impl From<DbError> for Fail {
    fn from(error: DbError) -> Self {
        Self::internal(&error.to_string())
    }
}

impl From<ReadError> for Fail {
    fn from(error: ReadError) -> Self {
        match error {
            ReadError::TooLarge => Self::bad_request(&error.to_string()),
            ReadError::Db(_) | ReadError::Corrupt(..) => Self::internal(&error.to_string()),
        }
    }
}

/// A query failed to compile or run. Offsets are JavaScript string indexes.
/// Adapted from Liberty's `routes/data/engine/failure.rs` (MIT).
pub fn query_error(error: GroqError, text: &str) -> Fail {
    let at = |offset: usize| {
        text.char_indices()
            .take_while(|(index, _)| *index < offset)
            .map(|(_, c)| c.len_utf16())
            .sum::<usize>()
    };
    let parse = |description: &str, start: usize, end: usize| {
        let mut error = Obj::new().str("description", description);
        if end > 0 {
            error = error.num("end", end);
        }
        error = error.str("query", text);
        if start > 0 {
            error = error.num("start", start);
        }
        Fail {
            status: 400,
            body: Obj::new()
                .raw("error", &error.str("type", "queryParseError").end())
                .end(),
        }
    };
    let name = |span: Range<usize>| text.get(span).unwrap_or_default().to_owned();
    match error {
        GroqError::Parse {
            kind,
            message,
            span,
        } => {
            let eof = at(text.len()) + 1;
            match kind {
                ParseKind::UnexpectedEofExpectedExpression => {
                    parse("unexpected end-of-file, expected expression", eof, eof)
                }
                ParseKind::UnclosedBracket { open } => {
                    parse("expected ']' following expression", at(open), eof)
                }
                ParseKind::UnclosedObject { open } => {
                    parse("expected '}' following object body", at(open), at(span.end))
                }
                ParseKind::Other => parse(&message, at(span.start), at(span.end)),
            }
        }
        GroqError::Validation { kind, span } => {
            let (start, end) = (at(span.start), at(span.end));
            match kind {
                ValidationKind::UndefinedParameter => parse(
                    &format!("param {} referenced, but not provided", name(span)),
                    start,
                    end.saturating_sub(1),
                ),
                ValidationKind::UnknownFunction => {
                    parse(&format!("Undefined function \"{}\"", name(span)), start, end)
                }
                _ => parse(&kind.to_string(), start, end),
            }
        }
        GroqError::Unsupported { function, span } => parse(
            &format!("function {function}() is not supported"),
            at(span.start),
            at(span.end),
        ),
        GroqError::Limit(limit) => Fail::bad_request(&format!("Query exceeds a limit: {limit}")),
        GroqError::Runtime { kind, .. } => Fail::bad_request(&kind.to_string()),
        GroqError::Source(source) => match source.downcast::<ReadError>() {
            Ok(error) => error.into(),
            Err(other) => Fail::internal(&other.to_string()),
        },
        GroqError::Internal { invariant, .. } => {
            Fail::internal(&format!("GROQ engine invariant broken: {invariant}"))
        }
    }
}
