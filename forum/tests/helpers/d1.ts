/**
 * Minimal Cloudflare D1 implementation backed by node:sqlite, so services run against the
 * real migrations (including FTS5 and CHECK constraints) in unit tests.
 */
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Value = string | number | bigint | null | Uint8Array;

function normalize(v: unknown): Value {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return v as Value;
}

class Stmt {
  constructor(
    private db: FakeD1,
    private sql: string,
    private params: Value[] = [],
  ) {}
  bind(...args: unknown[]) {
    return new Stmt(this.db, this.sql, args.map(normalize));
  }
  private prep(): StatementSync {
    return this.db.raw.prepare(this.sql);
  }
  _all() {
    const s = this.prep();
    if (s.columns().length === 0) {
      const r = s.run(...this.params);
      return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    }
    const rows = s.all(...this.params).map((r) => ({ ...(r as object) }));
    return { results: rows, success: true, meta: { changes: 0, last_row_id: 0 } };
  }
  async all() {
    return this._all();
  }
  async run() {
    return this._all();
  }
  async first(col?: string) {
    const r = this._all().results[0] as Record<string, unknown> | undefined;
    if (!r) return null;
    return col ? r[col] : r;
  }
  async raw(opts?: { columnNames?: boolean }) {
    const s = this.prep();
    if (s.columns().length === 0) {
      s.run(...this.params);
      return [];
    }
    s.setReturnArrays(true);
    const rows = s.all(...this.params) as unknown as unknown[][];
    if (opts?.columnNames) return [s.columns().map((c) => c.name), ...rows];
    return rows;
  }
}

export class FakeD1 {
  raw: DatabaseSync;
  constructor() {
    this.raw = new DatabaseSync(":memory:");
    this.raw.exec("PRAGMA foreign_keys = ON;");
  }
  prepare(sql: string) {
    return new Stmt(this, sql);
  }
  async batch(stmts: Stmt[]) {
    this.raw.exec("BEGIN");
    try {
      const out = stmts.map((s) => s._all());
      this.raw.exec("COMMIT");
      return out;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    }
  }
  async exec(sql: string) {
    this.raw.exec(sql);
    return { count: 0, duration: 0 };
  }
  migrate() {
    const dir = join(__dirname, "../../drizzle/migrations");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", "");
      this.raw.exec(sql);
    }
    return this;
  }
}

export class FakeKV {
  store = new Map<string, { value: string; exp?: number }>();
  now = () => Date.now();
  async get(key: string, type?: string) {
    const e = this.store.get(key);
    if (!e) return null;
    if (e.exp && e.exp <= this.now()) {
      this.store.delete(key);
      return null;
    }
    return type === "json" ? JSON.parse(e.value) : e.value;
  }
  async put(key: string, value: string, opts?: { expirationTtl?: number }) {
    this.store.set(key, { value, exp: opts?.expirationTtl ? this.now() + opts.expirationTtl * 1000 : undefined });
  }
  async delete(key: string) {
    this.store.delete(key);
  }
}

export class FakeR2 {
  objects = new Map<string, { body: Uint8Array; httpMetadata?: unknown; customMetadata?: Record<string, string> }>();
  async put(key: string, body: ArrayBuffer | Uint8Array, opts?: { httpMetadata?: unknown; customMetadata?: Record<string, string> }) {
    this.objects.set(key, { body: new Uint8Array(body as ArrayBuffer).slice(), httpMetadata: opts?.httpMetadata, customMetadata: opts?.customMetadata });
    return {};
  }
  async get(key: string) {
    const o = this.objects.get(key);
    if (!o) return null;
    return { body: o.body, httpMetadata: o.httpMetadata, customMetadata: o.customMetadata ?? {}, writeHttpMetadata() {}, arrayBuffer: async () => o.body.slice().buffer };
  }
  async delete(key: string | string[]) {
    for (const k of Array.isArray(key) ? key : [key]) this.objects.delete(k);
  }
}
