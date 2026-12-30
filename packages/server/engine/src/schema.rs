//! The tables of one dataset. The log is the source of truth: `documents`,
//! `refs` and `snapshots` follow from it.

/// Run once per object start; every statement is idempotent.
pub const SCHEMA: &[&str] = &[
    // `body` is the document's exact JSON text. `base` is the published id
    // the document belongs to, `variant` '' | 'drafts' | a release id,
    // `gone` a version that hides its document (`_system.delete`), `pub`
    // whether anonymous readers may see the id (no dot in it).
    "CREATE TABLE IF NOT EXISTS documents (
        rid INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        base TEXT NOT NULL,
        variant TEXT NOT NULL,
        type TEXT NOT NULL,
        rev TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_us INTEGER NOT NULL,
        pub INTEGER NOT NULL,
        gone INTEGER NOT NULL,
        body TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS documents_type ON documents(type, variant, base)",
    "CREATE INDEX IF NOT EXISTS documents_type_updated ON documents(type, updated_at)",
    "CREATE INDEX IF NOT EXISTS documents_updated ON documents(updated_at)",
    "CREATE INDEX IF NOT EXISTS documents_base ON documents(base, variant)",
    "CREATE INDEX IF NOT EXISTS documents_slug ON documents(json_extract(body, '$.slug.current')) WHERE json_extract(body, '$.slug.current') IS NOT NULL",
    // Every `_ref` in a document. `strong` references must exist.
    "CREATE TABLE IF NOT EXISTS refs (
        src INTEGER NOT NULL,
        ref TEXT NOT NULL,
        strong INTEGER NOT NULL,
        PRIMARY KEY (src, ref)) WITHOUT ROWID",
    "CREATE INDEX IF NOT EXISTS refs_ref ON refs(ref, strong, src)",
    // One row per transaction, numbered without gaps.
    "CREATE TABLE IF NOT EXISTS log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        txid TEXT NOT NULL UNIQUE,
        author TEXT NOT NULL,
        time_us INTEGER NOT NULL,
        mutations TEXT)",
    "CREATE INDEX IF NOT EXISTS log_time ON log(time_us)",
    // Mutations too long for one row (2 MB) continue here.
    "CREATE TABLE IF NOT EXISTS log_parts (
        seq INTEGER NOT NULL,
        part INTEGER NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (seq, part))",
    // One row per document a transaction changed, with the Mendoza patches
    // between its old and new content. `n` counts the document's changes.
    "CREATE TABLE IF NOT EXISTS log_docs (
        seq INTEGER NOT NULL,
        at INTEGER NOT NULL,
        doc_id TEXT NOT NULL,
        n INTEGER NOT NULL,
        prev_rev TEXT,
        rev TEXT,
        apply TEXT NOT NULL,
        revert TEXT NOT NULL,
        PRIMARY KEY (seq, at))",
    "CREATE INDEX IF NOT EXISTS log_docs_doc ON log_docs(doc_id, seq)",
    // Whole documents every so many changes, so old versions load quickly.
    "CREATE TABLE IF NOT EXISTS snapshots (
        doc_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        body TEXT NOT NULL,
        PRIMARY KEY (doc_id, seq))",
];
