import { describe, it, expect, beforeEach } from "vitest";
import { mockSupabase } from "@/lib/__tests__/helpers/supabaseMock";
import { completeSession } from "@/lib/assessment/actions";
import { missingQuestionIds } from "@/lib/assessment/completeness";
import { QUESTIONS } from "@/lib/assessment/questions";
import { makeAnswerRows, type AnswerSet } from "@/lib/__tests__/helpers/blueprintFixture";

const USER = "user-a";
const SESSION = "session-a";
const status = () => mockSupabase.tables.assessment_sessions[0].status;

function seed(overrides: AnswerSet = {}, mode = "romantic") {
  mockSupabase.seed("assessment_sessions", [{ id: SESSION, user_id: USER, status: "in_progress", mode }]);
  mockSupabase.seed("assessment_answers", makeAnswerRows(SESSION, overrides));
}
const without = (keep: (id: string) => boolean): AnswerSet =>
  Object.fromEntries(QUESTIONS.filter((q) => !keep(q.id)).map((q) => [q.id, undefined]));

describe("completeSession", () => {
  beforeEach(() => {
    mockSupabase.reset();
    mockSupabase.setSession(USER);
  });

  it("completes when every question is answered", async () => {
    seed();
    expect(await completeSession(SESSION)).toEqual({ success: true });
    expect(status()).toBe("completed");
  });

  it("refuses when only the last category is answered", async () => {
    seed(without((id) => id.startsWith("long_term_vision")));
    const result = await completeSession(SESSION);
    expect(result.error).toBe("Answer the remaining 81 questions to see your results.");
    expect(result.missingQuestionIds?.[0]).toBe("core_values_01");
    expect(status()).toBe("in_progress");
  });

  it("does not count invalid answers", async () => {
    seed({ lifestyle_01: 9 });
    expect((await completeSession(SESSION)).missingQuestionIds).toEqual(["lifestyle_01"]);
  });

  it("does not require children questions in friendships", async () => {
    const noChildren = without((id) => !id.startsWith("children"));
    seed(noChildren, "platonic");
    expect((await completeSession(SESSION)).success).toBe(true);

    mockSupabase.reset();
    mockSupabase.setSession(USER);
    seed(noChildren, "romantic");
    expect((await completeSession(SESSION)).missingQuestionIds).toHaveLength(7);
  });
});

describe("missingQuestionIds", () => {
  it("ignores answers that are not in the bank", () => {
    const strangers = new Set(Array.from({ length: 100 }, (_, i) => `other_${i}`));
    expect(missingQuestionIds("romantic", strangers)).toHaveLength(88);
    expect(missingQuestionIds("platonic", strangers)).toHaveLength(81);
  });
});
