//! Content releases and scheduled drafts: `sanity.action.release.*` as
//! mutations, planned by the release state machine in `liberty-mutate`.
//! Adapted from Liberty's `routes/data/actions/release.rs` and
//! `write/plan/release/` (MIT).

use std::collections::HashMap;

use liberty_core::{DocumentId, DocumentVariant, ReleaseId, Rev};
use liberty_mutate::{
    Document, InvalidDocument, Mutation, ReleaseAction, ReleaseError, ReleaseIfExists, ReleaseView,
    StoredDocument, TxnContext, TxnError, TxnPlan, TxnSource, TxnView, decode_action_patch,
    plan_release, plan_transaction,
};
use liberty_value::{Object, Value};
use liberty_wire::actions::{Action as Wire, ReleaseIfExists as WireIfExists};

use crate::fail::{Fail, Item, mutation_error, release_error};
use crate::history;
use crate::host;

pub fn decode(wire: Wire<Value, Value>) -> Result<ReleaseAction, String> {
    Ok(match wire {
        Wire::ReleaseCreate(a) => ReleaseAction::Create {
            release: a.release_id,
            metadata: a.metadata,
        },
        Wire::ReleaseEdit(a) => ReleaseAction::Edit {
            patch: decode_action_patch(
                a.release_id.document_id().map_err(|e| e.to_string())?,
                &a.patch,
            )
            .map_err(|e| e.to_string())?,
            release: a.release_id,
            if_revision: a.if_revision_id,
        },
        Wire::ReleasePublish(a) => ReleaseAction::Publish {
            release: a.release_id,
            if_revision: a.if_revision_id,
        },
        Wire::ReleaseArchive(a) => ReleaseAction::Archive {
            release: a.release_id,
            if_revision: a.if_revision_id,
        },
        Wire::ReleaseUnarchive(a) => ReleaseAction::Unarchive {
            release: a.release_id,
            if_revision: a.if_revision_id,
        },
        Wire::ReleaseSchedule(a) => ReleaseAction::Schedule {
            publish_at: a
                .publish_at
                .parse()
                .map_err(|e| format!("invalid publishAt timestamp: {e}"))?,
            release: a.release_id,
        },
        Wire::ReleaseUnschedule(a) => ReleaseAction::Unschedule {
            release: a.release_id,
            if_revision: a.if_revision_id,
        },
        Wire::ReleaseDelete(a) => ReleaseAction::Delete {
            release: a.release_id,
            if_revision: a.if_revision_id,
        },
        Wire::ReleaseImport(a) => {
            let ((Some(document), None) | (None, Some(document))) = (a.attributes, a.document)
            else {
                return Err(
                    "release.import requires exactly one of `attributes` or `document`".to_owned(),
                );
            };
            ReleaseAction::Import {
                release: a.release_id,
                document,
                if_exists: match a.if_exists {
                    WireIfExists::Fail => ReleaseIfExists::Fail,
                    WireIfExists::Ignore => ReleaseIfExists::Ignore,
                    WireIfExists::Replace => ReleaseIfExists::Replace,
                },
            }
        }
        _ => return Err("release actions cannot be combined with other actions".to_owned()),
    })
}

/// The dataset as the actions so far leave it.
struct Overlay<'a, S> {
    stored: &'a mut S,
    docs: HashMap<DocumentId, Option<StoredDocument>>,
}

impl<S: TxnSource<Error = Fail>> Overlay<'_, S> {
    /// Every `versions.<release>.*` document.
    fn versions(&mut self, release: &ReleaseId) -> Result<Vec<StoredDocument>, Fail> {
        let mut ids = version_ids(release)?;
        for (id, doc) in &self.docs {
            if doc.is_some() && variant_is(id, release) && !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        let mut found = Vec::with_capacity(ids.len());
        for id in ids {
            found.extend(self.document(&id)?);
        }
        Ok(found)
    }

    fn apply(&mut self, plan: &TxnPlan<'_>, rev: &Rev) {
        for write in plan.writes() {
            let next = write.after.map(|body| StoredDocument {
                rev: rev.clone(),
                updated_at: write.updated_at,
                body: body.clone(),
            });
            self.docs.insert(write.id.clone(), next);
        }
    }
}

impl<S: TxnSource<Error = Fail>> TxnSource for Overlay<'_, S> {
    type Error = Fail;

    fn document(&mut self, id: &DocumentId) -> Result<Option<StoredDocument>, Fail> {
        match self.docs.get(id) {
            Some(doc) => Ok(doc.clone()),
            None => self.stored.document(id),
        }
    }

    fn select(
        &mut self,
        _: &str,
        _: &Object,
        _: &TxnView<'_>,
        _: usize,
    ) -> Result<Vec<DocumentId>, Fail> {
        Err(Fail::internal("a release action selected by query"))
    }
}

fn variant_is(id: &DocumentId, release: &ReleaseId) -> bool {
    matches!(id.variant(), DocumentVariant::Version(of) if of == release)
}

fn version_ids(release: &ReleaseId) -> Result<Vec<DocumentId>, Fail> {
    host::open(
        "SELECT id FROM documents WHERE id > 'versions.' || ?1 || '.' AND id < 'versions.' || ?1 || '/' \
         ORDER BY id",
        1,
        &[release.as_str().into()],
    )?
    .map(|row| {
        host::take(&mut row?)?
            .text()?
            .parse()
            .map_err(|e| Fail::internal(&format!("stored id: {e}")))
    })
    .collect()
}

/// The mutations that carry out `actions`, in order. Each action sees what
/// the ones before it did.
pub fn expand<S: TxnSource<Error = Fail>>(
    actions: &[ReleaseAction],
    stored: &mut S,
    cx: &mut TxnContext<'_>,
) -> Result<Vec<Mutation>, Fail> {
    let mut overlay = Overlay {
        stored,
        docs: HashMap::new(),
    };
    let mut all = Vec::new();
    for (index, action) in actions.iter().enumerate() {
        let release = action.release_id();
        let refused = |error: &ReleaseError| release_error(index, error);
        let doc_id = release
            .document_id()
            .map_err(|e| refused(&ReleaseError::InvalidDocument(InvalidDocument::InvalidId(e))))?;
        let current = overlay.document(&doc_id)?;
        let versions = overlay.versions(release)?;
        let plan = plan_release(
            action,
            ReleaseView {
                release: current.as_ref(),
                versions: &versions,
                published: &[],
            },
            cx.now,
        )
        .map_err(|e| refused(&e))?;
        let mut mutations = plan.mutations;
        for id in plan.needs_history {
            // Archived versions come back as they were last.
            if let Some(body) = history::last(&id.to_string())? {
                let document = Document::new(body)
                    .map_err(|e| refused(&ReleaseError::InvalidDocument(e)))?;
                mutations.push(Mutation::CreateOrReplace(document));
            }
        }
        if index + 1 < actions.len() {
            let next = plan_transaction(&mutations, &mut overlay, cx).map_err(|e| match e {
                TxnError::Mutation(error) => {
                    let id = error.id.as_ref().map(ToString::to_string);
                    mutation_error(index, id.as_deref(), &error.kind)
                }
                TxnError::Source { error, .. } => error,
            })?;
            let next = next.into_owned();
            overlay.apply(&next, &Rev::from(cx.transaction.clone()));
        }
        all.extend(mutations);
    }
    Ok(all)
}

/// What a release will publish may not change under its schedule: no edits to
/// its versions, and no deleting what they replace.
pub fn check_locks(plan: &TxnPlan<'_>) -> Result<(), Fail> {
    for write in plan.writes() {
        let id = write.id.to_string();
        let (locked, text) = match write.id.variant() {
            DocumentVariant::Version(release) => (
                scheduled("r.id = '_.releases.' || ?1", release.as_str())?,
                "cannot be changed while that release is scheduled",
            ),
            DocumentVariant::Published if write.after.is_none() => (
                scheduled(
                    "EXISTS (SELECT 1 FROM documents v WHERE v.base = ?1 \
                     AND r.id = '_.releases.' || v.variant)",
                    &id,
                )?,
                "cannot be deleted while that release is scheduled",
            ),
            _ => continue,
        };
        if let Some(release) = locked {
            return Err(Fail::mutation(
                409,
                None,
                Item::invalid(format!(
                    "Document \"{id}\" is part of the scheduled release \"{release}\" and {text}"
                )),
            ));
        }
    }
    Ok(())
}

fn scheduled(which: &str, bind: &str) -> Result<Option<String>, Fail> {
    let row = host::first(
        &format!(
            "SELECT substr(r.id, 12) FROM documents r WHERE r.type = 'system.release' \
             AND json_extract(r.body, '$.state') = 'scheduled' AND {which} LIMIT 1"
        ),
        1,
        &[bind.into()],
    )?;
    Ok(row.map(|mut row| host::take(&mut row)?.text()).transpose()?)
}
