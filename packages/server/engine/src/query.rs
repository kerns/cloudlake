//! `/data/query`, and compiled queries shared by every caller.

use std::sync::Arc;

use liberty_core::{ApiVersion, EvaluationMemory, Limits, Perspective, ProjectId, QueryCacheLimits, QueryLimits};
use liberty_groq::{
    DateTime, EvalContext, Mode, ParseOptions, Query, QueryCache, SanityScope, SourceMapMode,
    SourceMapSource, evaluate, evaluate_with_source_map,
};
use serde::Deserialize;

use crate::fail::{Fail, query_error};
use crate::json::{Obj, array, quote};
use crate::source::DbSource;
use crate::sql::View;

/// Who asks, and at which API version.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Caller {
    /// `v1`, `vX` or `vYYYY-MM-DD`.
    pub api: String,
    /// The user id; none: anonymous.
    pub identity: Option<String>,
    /// Only documents without a dot in their id are visible.
    pub public_only: bool,
    /// Nothing is visible: a private dataset, an unknown caller.
    pub no_access: bool,
    pub project: String,
    pub dataset: String,
    /// `Date.now()`.
    pub now: f64,
}

impl Caller {
    pub fn version(&self) -> Result<ApiVersion, Fail> {
        self.api
            .parse()
            .map_err(|e: liberty_core::ApiVersionError| Fail::bad_request(&e.to_string()))
    }

    pub fn context(&self, params: liberty_groq::Params) -> EvalContext {
        #[allow(clippy::cast_possible_truncation)]
        let now = DateTime::from_millis(self.now as i64).unwrap_or(DateTime::EPOCH);
        let mut cx = EvalContext::new(now);
        cx.params = params;
        cx.identity = self.identity.as_deref().map(Arc::from);
        cx.sanity = Some(SanityScope {
            project_id: Arc::from(self.project.as_str()),
            dataset: Arc::from(self.dataset.as_str()),
        });
        cx.limits = LIMITS;
        cx
    }
}

/// Budgets that fit a Durable Object: 128 MB and 30 seconds of CPU.
const LIMITS: QueryLimits = QueryLimits {
    max_steps: 200_000_000,
    max_output_values: 5_000_000,
    memory: EvaluationMemory::split(160 << 20),
    ..Limits::DEFAULT.query
};

thread_local! {
    static CACHE: QueryCache = QueryCache::new(QueryCacheLimits {
        bytes: 8 << 20,
        max_entry_bytes: 1 << 20,
    });
}

/// Compiles `text`, or reuses an earlier compile of the same text.
pub fn compile(text: &str, mode: Mode, caller: &Caller, cx: &EvalContext) -> Result<Arc<Query>, Fail> {
    let options = ParseOptions::for_api(mode, caller.version()?);
    let project: ProjectId = "cloudlake"
        .parse()
        .map_err(|_| Fail::internal("project id"))?;
    CACHE
        .with(|cache| cache.compile(&project, text, &options, cx))
        .map_err(|error| query_error(error, text))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryRequest {
    pub query: String,
    #[serde(default)]
    pub params: liberty_groq::Params,
    #[serde(default)]
    pub perspective: Option<String>,
    #[serde(default)]
    pub source_map: Option<String>,
    /// `true`: the plan too; `only`: the plan instead of the result.
    #[serde(default)]
    pub explain: Option<String>,
    /// Evaluate over every document with nothing pushed to SQL (tests).
    #[serde(default)]
    pub reference: bool,
    #[serde(flatten)]
    pub caller: Caller,
}

/// The answer's fields, without the braces: `"result":…`.
pub fn query(request: QueryRequest) -> Result<Vec<u8>, Fail> {
    let version = request.caller.version()?;
    let perspective = match request.perspective.as_deref() {
        Some(text) => text
            .parse()
            .map_err(|e: liberty_core::PerspectiveError| Fail::bad_request(&e.to_string()))?,
        None => Perspective::default_for(version),
    };
    let cx = request.caller.context(request.params);
    let compiled = compile(&request.query, Mode::Normal, &request.caller, &cx)?;
    let source = DbSource::new(
        View {
            nothing: request.caller.no_access,
            ..View::new(&perspective, request.caller.public_only)
        },
        request.reference,
        request.explain.is_some(),
    );
    let failed = |error| query_error(error, &request.query);
    let mut out = b"\"result\":".to_vec();
    let max = LIMITS.memory.output;
    let map = match request.source_map.as_deref() {
        None | Some("false") => {
            let value = evaluate(&compiled, &source, &cx).map_err(failed)?;
            out.append(&mut value.to_json_bytes(max, None).map_err(failed)?);
            None
        }
        Some(mode) => {
            let mode = if mode == "withKeyArraySelector" {
                SourceMapMode::WithKeyArraySelector
            } else {
                SourceMapMode::Index
            };
            let (value, map) =
                evaluate_with_source_map(&compiled, &source, &cx, mode).map_err(failed)?;
            out.append(&mut value.to_json_bytes(max, None).map_err(failed)?);
            Some(map)
        }
    };
    if let Some(map) = map {
        let documents = map.documents.iter().map(|doc| {
            Obj::new()
                .str("_id", &doc.id)
                .str("_type", &doc.doc_type)
                .end()
        });
        let mappings = map.mappings.iter().fold(Obj::new(), |all, (path, mapping)| {
            let SourceMapSource::DocumentValue { document, path: at } = mapping.source;
            let source = Obj::new()
                .num("document", document)
                .num("path", at)
                .str("type", "documentValue")
                .end();
            let one = Obj::new().raw("source", &source).str("type", "value").end();
            all.raw(path, &one)
        });
        let json = Obj::new()
            .raw("documents", &array(documents))
            .raw("mappings", &mappings.end())
            .raw("paths", &array(map.paths.iter().map(|path| quote(path))))
            .end();
        out.extend_from_slice(b",\"resultSourceMap\":");
        out.extend_from_slice(json.as_bytes());
    }
    if let Some(plan) = source.explained() {
        // The scans are only known once they ran, so "only" runs them too.
        if request.explain.as_deref() == Some("only") {
            out = b"\"result\":null".to_vec();
        }
        out.extend_from_slice(b",\"explain\":");
        out.extend_from_slice(quote(&plan).as_bytes());
    }
    Ok(out)
}
