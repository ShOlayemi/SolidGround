import { describe, it, expect, beforeEach } from "vitest";
import { mockSupabase } from "@/lib/__tests__/helpers/supabaseMock";
import { buildMatch } from "../alignment";
import { computeMatch } from "../match";
import { normalizePriorities, priorityWeight } from "../priorities";
import { getMyMatchPriorities, saveMyMatchPriorities } from "../priority-actions";
import { MATCH_VERSION } from "../matching-config";
import { makeAnswerRows, makeAnswers, makeBlueprintResults, type AnswerSet } from "@/lib/__tests__/helpers/blueprintFixture";

// Opposite on six lifestyle questions, otherwise identical.
const LIFESTYLE_A: AnswerSet = { lifestyle_01: 1, lifestyle_02: 1, lifestyle_03: 1, lifestyle_04: 1, lifestyle_05: 1, lifestyle_06: 1 };
const LIFESTYLE_B: AnswerSet = { lifestyle_01: 5, lifestyle_02: 5, lifestyle_03: 5, lifestyle_04: 5, lifestyle_05: 5, lifestyle_06: 5 };

function score(a: readonly string[] = [], b: readonly string[] = []) {
  const side = (id: string, answers: AnswerSet, priorities: readonly string[]) => ({
    results: makeBlueprintResults(id, `session-${id}`),
    answers: new Map(Object.entries(makeAnswers(answers))),
    priorities,
  });
  return buildMatch("romantic", side("a", LIFESTYLE_A, a), side("b", LIFESTYLE_B, b));
}

describe("normalizePriorities", () => {
  it("accepts up to three known topics, de-duplicated, in assessment order", () => {
    expect(normalizePriorities(["money", "core_values", "money"])).toEqual(["core_values", "money"]);
    expect(normalizePriorities([])).toEqual([]);
  });

  it("rejects too many or unknown topics", () => {
    expect(normalizePriorities(["money", "career", "family", "children"])).toBeNull();
    expect(normalizePriorities(["money", "dating"])).toBeNull();
    expect(normalizePriorities("money")).toBeNull();
  });
});

describe("priorities in a match", () => {
  it("weights a topic by both people's picks", () => {
    expect(priorityWeight("money", [], [])).toBe(1);
    expect(priorityWeight("money", ["money"], [])).toBe(1.5);
    expect(priorityWeight("money", ["money"], ["money"])).toBe(2);
  });

  it("lowers the score when a topic you differ on matters more", () => {
    const base = score().alignment.overallAlignment!;
    const one = score(["lifestyle"]).alignment.overallAlignment!;
    const both = score(["lifestyle"], ["lifestyle"]).alignment.overallAlignment!;
    expect(one).toBeLessThan(base);
    expect(both).toBeLessThan(one);
    // Raising a topic you agree on does the opposite.
    expect(score(["money"], ["money"]).alignment.overallAlignment!).toBeGreaterThan(base);
  });

  it("gives the same result whoever made the pick, and never stores the picks", () => {
    const fromA = score(["lifestyle"], []);
    const fromB = score([], ["lifestyle"]);
    expect(fromA.alignment.overallAlignment).toBe(fromB.alignment.overallAlignment);
    expect(fromA.report).toEqual(fromB.report);
    expect(fromA.alignment.version).toBe(MATCH_VERSION);
    expect(JSON.stringify(fromA)).not.toMatch(/priorit/i);
  });
});

describe("computeMatch reads each person's priorities", () => {
  beforeEach(() => {
    mockSupabase.reset();
    mockSupabase.seed("assessment_sessions", [
      { id: "session-a", user_id: "user-a", status: "completed" },
      { id: "session-b", user_id: "user-b", status: "completed" },
    ]);
    mockSupabase.seed("assessment_answers", [...makeAnswerRows("session-a", LIFESTYLE_A), ...makeAnswerRows("session-b", LIFESTYLE_B)]);
  });

  const run = () =>
    computeMatch(
      mockSupabase.client as never,
      "romantic",
      { userId: "user-a", sessionId: "session-a", results: makeBlueprintResults("user-a", "session-a") },
      { userId: "user-b", sessionId: "session-b", results: makeBlueprintResults("user-b", "session-b") },
    );

  it("uses the saved picks", async () => {
    const without = (await run()).alignment.overallAlignment;
    mockSupabase.seed("match_priorities", [{ user_id: "user-b", categories: ["lifestyle"] }]);
    const withPick = (await run()).alignment.overallAlignment;
    expect(withPick).toBe(score([], ["lifestyle"]).alignment.overallAlignment);
    expect(withPick).toBeLessThan(without!);
  });
});

describe("priority actions", () => {
  beforeEach(() => {
    mockSupabase.reset();
    mockSupabase.setSession("user-a");
  });

  it("saves and reads your own picks", async () => {
    expect(await saveMyMatchPriorities(["money", "core_values"])).toEqual({ success: true, categories: ["core_values", "money"] });
    expect(mockSupabase.tables.match_priorities).toHaveLength(1);
    expect(mockSupabase.tables.match_priorities[0]).toMatchObject({ user_id: "user-a", categories: ["core_values", "money"] });
    expect(await getMyMatchPriorities()).toEqual({ success: true, categories: ["core_values", "money"] });

    await saveMyMatchPriorities([]);
    expect(mockSupabase.tables.match_priorities).toHaveLength(1);
    expect((await getMyMatchPriorities()).categories).toEqual([]);
  });

  it("refuses invalid picks and signed-out users", async () => {
    expect((await saveMyMatchPriorities(["money", "career", "family", "lifestyle"])).success).toBe(false);
    expect(mockSupabase.tables.match_priorities ?? []).toHaveLength(0);
    mockSupabase.clearSession();
    expect(await saveMyMatchPriorities(["money"])).toEqual({ success: false, error: "Not authenticated." });
  });
});
