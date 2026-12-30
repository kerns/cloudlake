/* tslint:disable */
/* eslint-disable */

export function __wbg_reset_state(): void;

/**
 * The documents the last commit changed, as `[{"id","type"}]`.
 */
export function changed(): string;

/**
 * Refuses a webhook whose filter or projection does not compile.
 */
export function check_hook(hook: string): void;

/**
 * Applies a `/data/mutate` or `/data/actions` request. Call it inside a
 * storage transaction, then `deliver` once it is committed.
 */
export function commit(json: string): string;

/**
 * The changes of the last commit as events for each listener: a JSON array
 * with one array of `{id, data}` per listener (or `{error}` when its query
 * failed). Forgets the changes.
 */
export function deliver(listeners: string): string;

/**
 * Documents as they were at a revision or time: a JSON array.
 */
export function document_at(json: string): string;

/**
 * What the last commit makes each webhook send (see `hooks::messages`).
 * Call it before `deliver`, which forgets the changes.
 */
export function hook_messages(hooks: string): string;

/**
 * Checks a listener's query. Returns the event id its `welcome` carries.
 */
export function listen(listener: string): string;

/**
 * Creates the tables that are missing.
 */
export function migrate(): void;

/**
 * The logged mutations of transaction `seq`.
 */
export function mutations_of(seq: number): string;

/**
 * Runs a query; returns the answer's fields as JSON without the braces.
 */
export function query(json: string): Uint8Array;

/**
 * The events a listener missed since event `last`, or `null` when it has to
 * start over.
 */
export function replay(listener: string, last: string): string;

/**
 * `[live heap bytes, peak heap bytes since the last call, statements run]`.
 */
export function usage(): Float64Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly changed: () => [number, number];
    readonly check_hook: (a: number, b: number) => [number, number];
    readonly commit: (a: number, b: number) => [number, number, number, number];
    readonly deliver: (a: number, b: number) => [number, number, number, number];
    readonly document_at: (a: number, b: number) => [number, number, number, number];
    readonly hook_messages: (a: number, b: number) => [number, number, number, number];
    readonly listen: (a: number, b: number) => [number, number, number, number];
    readonly migrate: () => [number, number];
    readonly mutations_of: (a: number) => [number, number, number, number];
    readonly query: (a: number, b: number) => [number, number, number, number];
    readonly replay: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly usage: () => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
