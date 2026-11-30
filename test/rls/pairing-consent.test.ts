// Pairing consent (migration 041), checked against the real migrations.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, runAs } from "./harness";

const ATTACKER = "00000000-0000-4000-8000-00000000000a";
const VICTIM = "00000000-0000-4000-8000-00000000000b";
const FRIEND = "00000000-0000-4000-8000-00000000000c";
/** Each user's completed assessment session id. */
const S = (u: string) => u.replace("-8000-", "-9000-");
const PAIRING = "00000000-0000-4000-a000-000000000001";
const REQUEST = "00000000-0000-4000-b000-000000000001";

// RLS_MAX_MIGRATION=40 runs the same tests without the fix.
const upTo = Number(process.env.RLS_MAX_MIGRATION ?? Infinity);
let db: PGlite;
const user = (id: string, sql: string, params?: unknown[]) => runAs(db, "authenticated", id, sql, params);
const service = (sql: string, params?: unknown[]) => runAs(db, "service_role", null, sql, params);

/** Assert the database refused the statement with "insufficient privilege". */
async function expectDenied(attempt: Promise<unknown>) {
  const outcome = await attempt.then(
    () => "allowed",
    (err: { code?: string }) => err.code,
  );
  expect(outcome).toBe("42501");
}

beforeAll(async () => {
  db = await createDb(upTo);
}, 60_000);
afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec("DELETE FROM auth.users");
  for (const id of [ATTACKER, VICTIM, FRIEND]) {
    await db.query("INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)", [
      id,
      `${id}@example.com`,
      { full_name: "Test User" },
    ]);
    await db.query(
      "INSERT INTO assessment_sessions (id, user_id, status, completed_at) VALUES ($1, $2, 'completed', now())",
      [S(id), id],
    );
  }
});

const invite = () =>
  user(
    ATTACKER,
    "INSERT INTO pairings (id, invite_code, inviter_user_id, inviter_session_id, status) VALUES ($1, 'code-1', $2, $3, 'pending')",
    [PAIRING, ATTACKER, S(ATTACKER)],
  );
const complete = (invitee: string) =>
  service(
    "UPDATE pairings SET invitee_user_id = $1, invitee_session_id = $2, status = 'completed' WHERE id = $3",
    [invitee, S(invitee), PAIRING],
  );
const request = (from: string, to: string, status = "pending") =>
  user(from, "INSERT INTO connection_requests (id, from_user_id, to_user_id, status) VALUES ($1, $2, $3, $4)", [
    REQUEST,
    from,
    to,
    status,
  ]);

describe("pairings: attacks are refused", () => {
  it("cannot insert a completed pairing naming someone else", async () => {
    await expectDenied(
      user(
        ATTACKER,
        "INSERT INTO pairings (invite_code, inviter_user_id, inviter_session_id, invitee_user_id, invitee_session_id, status) VALUES ('x', $1, $2, $3, $2, 'completed')",
        [ATTACKER, S(ATTACKER), VICTIM],
      ),
    );
  });

  it("cannot add an invitee to a pending pairing", async () => {
    await invite();
    await expectDenied(
      user(
        ATTACKER,
        "UPDATE pairings SET invitee_user_id = $1, invitee_session_id = $2, status = 'completed' WHERE id = $3",
        [VICTIM, S(ATTACKER), PAIRING],
      ),
    );
  });

  it("the inviter cannot swap the invitee", async () => {
    await invite();
    await complete(FRIEND);
    await expectDenied(user(ATTACKER, "UPDATE pairings SET invitee_user_id = $1 WHERE id = $2", [VICTIM, PAIRING]));
  });

  it("the invitee cannot swap the inviter", async () => {
    await invite();
    await complete(FRIEND);
    await expectDenied(user(FRIEND, "UPDATE pairings SET inviter_user_id = $1 WHERE id = $2", [VICTIM, PAIRING]));
  });
});

describe("pairings: legitimate flows still work", () => {
  it("a user can create a pending invite and the server can complete it", async () => {
    await invite();
    await complete(FRIEND);
    const { rows } = await user(FRIEND, "SELECT status FROM pairings WHERE id = $1", [PAIRING]);
    expect(rows).toEqual([{ status: "completed" }]);
  });

  it("a participant can refresh alignment_results", async () => {
    await invite();
    await complete(FRIEND);
    const { affectedRows } = await user(
      FRIEND,
      `UPDATE pairings SET alignment_results = '{"overallAlignment": 80}' WHERE id = $1`,
      [PAIRING],
    );
    expect(affectedRows).toBe(1);
  });

  it("an invitee can delete their session, and an account can be deleted", async () => {
    await invite();
    await complete(FRIEND);
    await user(FRIEND, "DELETE FROM assessment_sessions WHERE id = $1", [S(FRIEND)]);
    await db.query("DELETE FROM auth.users WHERE id = $1", [FRIEND]);
    const { rows } = await db.query("SELECT invitee_user_id, invitee_session_id, status FROM pairings WHERE id = $1", [
      PAIRING,
    ]);
    expect(rows).toEqual([{ invitee_user_id: null, invitee_session_id: null, status: "completed" }]);
  });
});

describe("connection requests", () => {
  it("the receiver cannot rewrite who sent the request", async () => {
    await request(FRIEND, ATTACKER);
    await expectDenied(
      user(ATTACKER, "UPDATE connection_requests SET from_user_id = $1 WHERE id = $2", [VICTIM, REQUEST]),
    );
  });

  it("cannot be created already accepted", async () => {
    await expectDenied(request(ATTACKER, VICTIM, "accepted"));
  });

  it("cannot be reopened once handled", async () => {
    await request(FRIEND, ATTACKER);
    await service("UPDATE connection_requests SET status = 'accepted' WHERE id = $1", [REQUEST]);
    await expectDenied(user(ATTACKER, "UPDATE connection_requests SET status = 'pending' WHERE id = $1", [REQUEST]));
  });

  it("the receiver can accept and the sender can cancel", async () => {
    await request(FRIEND, ATTACKER);
    const accepted = await user(ATTACKER, "UPDATE connection_requests SET status = 'accepted' WHERE id = $1", [REQUEST]);
    expect(accepted.affectedRows).toBe(1);
    const cancelled = await user(FRIEND, "DELETE FROM connection_requests WHERE id = $1", [REQUEST]);
    expect(cancelled.affectedRows).toBe(1);
  });
});
