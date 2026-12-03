// Match priorities and cached insights (migration 042), checked against the real migrations.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, runAs } from "./harness";

const ME = "00000000-0000-4000-8000-00000000000a";
const PARTNER = "00000000-0000-4000-8000-00000000000b";
const S = (u: string) => u.replace("-8000-", "-9000-");

let db: PGlite;
const user = (id: string, sql: string, params?: unknown[]) => runAs(db, "authenticated", id, sql, params);
const service = (sql: string, params?: unknown[]) => runAs(db, "service_role", null, sql, params);

beforeAll(async () => {
  db = await createDb();
}, 60_000);
afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec("DELETE FROM auth.users");
  for (const id of [ME, PARTNER]) {
    await db.query("INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)", [id, `${id}@example.com`, { full_name: "Test User" }]);
    await db.query("INSERT INTO assessment_sessions (id, user_id, status, completed_at) VALUES ($1, $2, 'completed', now())", [S(id), id]);
  }
});

describe("match_priorities", () => {
  it("lets people save and change only their own picks", async () => {
    await user(ME, "INSERT INTO match_priorities (user_id, categories) VALUES ($1, ARRAY['money'])", [ME]);
    await user(ME, "UPDATE match_priorities SET categories = ARRAY['money','career'] WHERE user_id = $1", [ME]);
    const mine = await user(ME, "SELECT categories FROM match_priorities");
    expect(mine.rows).toEqual([{ categories: ["money", "career"] }]);

    await expect(user(ME, "INSERT INTO match_priorities (user_id, categories) VALUES ($1, ARRAY['money'])", [PARTNER])).rejects.toMatchObject({ code: "42501" });
  });

  it("hides each person's picks from everyone else, but not from the server", async () => {
    await user(PARTNER, "INSERT INTO match_priorities (user_id, categories) VALUES ($1, ARRAY['family'])", [PARTNER]);
    expect((await user(ME, "SELECT * FROM match_priorities")).rows).toEqual([]);
    expect((await runAs(db, "anon", null, "SELECT * FROM match_priorities")).rows).toEqual([]);
    const changed = await user(ME, "UPDATE match_priorities SET categories = '{}' WHERE user_id = $1", [PARTNER]);
    expect(changed.affectedRows).toBe(0);
    expect((await service("SELECT categories FROM match_priorities WHERE user_id = $1", [PARTNER])).rows).toEqual([{ categories: ["family"] }]);
  });

  it("allows at most three known topics", async () => {
    await expect(
      user(ME, "INSERT INTO match_priorities (user_id, categories) VALUES ($1, ARRAY['money','career','family','children'])", [ME]),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(user(ME, "INSERT INTO match_priorities (user_id, categories) VALUES ($1, ARRAY['dating'])", [ME])).rejects.toMatchObject({ code: "23514" });
  });

  it("is removed with the account", async () => {
    await user(ME, "INSERT INTO match_priorities (user_id, categories) VALUES ($1, ARRAY['money'])", [ME]);
    await db.query("DELETE FROM auth.users WHERE id = $1", [ME]);
    expect((await service("SELECT * FROM match_priorities")).rows).toEqual([]);
  });
});

describe("ai_insights", () => {
  const INSERT = `INSERT INTO ai_insights (user_id, session_id, blueprint_summary, personal_strengths, growth_opportunities,
    reflection_questions, communication_recommendations, relationship_readiness) VALUES ($1, $2, $3, '[]', '[]', '[]', '[]', '{}')`;
  const UPSERT = `${INSERT} ON CONFLICT (session_id) DO UPDATE SET blueprint_summary = EXCLUDED.blueprint_summary`;

  it("lets people replace their own cached insights", async () => {
    await user(ME, INSERT, [ME, S(ME), "old"]);
    await user(ME, UPSERT, [ME, S(ME), "new"]);
    expect((await user(ME, "SELECT blueprint_summary FROM ai_insights")).rows).toEqual([{ blueprint_summary: "new" }]);
  });

  it("does not let anyone change someone else's", async () => {
    await user(PARTNER, INSERT, [PARTNER, S(PARTNER), "theirs"]);
    const changed = await user(ME, "UPDATE ai_insights SET blueprint_summary = 'mine'");
    expect(changed.affectedRows).toBe(0);
    expect((await service("SELECT blueprint_summary FROM ai_insights")).rows).toEqual([{ blueprint_summary: "theirs" }]);
  });
});
