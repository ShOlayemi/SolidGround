// One pending connection request per pair (migration 043), checked against the real migrations.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, runAs } from "./harness";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

// RLS_MAX_MIGRATION=42 runs the same tests without the fix.
const upTo = Number(process.env.RLS_MAX_MIGRATION ?? Infinity);
let db: PGlite;
const service = (sql: string, params?: unknown[]) => runAs(db, "service_role", null, sql, params);
const request = (from: string, to: string, status = "pending") =>
  service("INSERT INTO connection_requests (from_user_id, to_user_id, status) VALUES ($1, $2, $3) RETURNING id", [from, to, status]);

beforeAll(async () => {
  db = await createDb(upTo);
}, 60_000);
afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec("DELETE FROM auth.users");
  for (const id of [A, B]) {
    await db.query("INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)", [id, `${id}@example.com`, { full_name: "Test User" }]);
  }
});

describe("connection_requests", () => {
  it("lets a second request from the same person be declined", async () => {
    await request(A, B, "declined");
    const { rows } = await request(A, B);
    await service("UPDATE connection_requests SET status = 'declined' WHERE id = $1", [rows[0].id]);
    expect((await service("SELECT count(*)::int AS n FROM connection_requests WHERE status = 'declined'")).rows[0].n).toBe(2);
  });

  it("lets people who reconnect accept again", async () => {
    await request(A, B, "accepted");
    const { rows } = await request(A, B);
    await service("UPDATE connection_requests SET status = 'accepted' WHERE id = $1", [rows[0].id]);
  });

  it("allows only one pending request per pair, in either direction", async () => {
    await request(A, B);
    await expect(request(A, B)).rejects.toMatchObject({ code: "23505" });
    await expect(request(B, A)).rejects.toMatchObject({ code: "23505" });
  });
});
