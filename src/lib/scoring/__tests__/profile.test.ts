import { describe, it, expect } from "vitest";
import { buildBlueprintProfile, MIN_SKILL_ANSWERS, SKILL_LABELS } from "@/lib/scoring/profile";
import { QUESTIONS } from "@/lib/assessment/questions";
import { SKILL_QUESTIONS } from "@/lib/pairings/matching-config";
import { getScoringConfig } from "@/lib/scoring/scoring-config";
import { makeAnswers, type AnswerSet } from "@/lib/__tests__/helpers/blueprintFixture";
import type { RelationshipType } from "@/types";

const build = (answers: AnswerSet, mode: RelationshipType = "romantic") =>
  buildBlueprintProfile({ sessionId: "s1", mode, answers: new Map(Object.entries(answers).filter(([, v]) => v !== undefined)) });

const preferences = QUESTIONS.filter((q) => q.type === "likert_5" && !SKILL_QUESTIONS.has(q.id));
const allPreferences = (value: number): AnswerSet => Object.fromEntries(preferences.map((q) => [q.id, value]));
const skillsAt = (healthy: boolean): AnswerSet =>
  Object.fromEntries([...SKILL_QUESTIONS].map((id) => [id, (getScoringConfig(id)?.direction === "negative") === healthy ? 1 : 5]));

describe("buildBlueprintProfile", () => {
  it("scores only relationship skills", () => {
    const profile = build(makeAnswers());
    expect(profile.version).toBe(2);
    expect(profile.skills.score).toBe(75);
    expect(profile.skills.answered).toBe(12);
    expect(profile.coverage).toBe(100);
  });

  it("gives the same skills score whatever the preferences", () => {
    const scores = [makeAnswers(), makeAnswers(allPreferences(5)), makeAnswers(allPreferences(1)), makeAnswers({ lifestyle_03: 5, children_05: "none" })].map(
      (a) => build(a).skills.score,
    );
    expect(new Set(scores)).toEqual(new Set([75]));
  });

  it("lists strengths and skills to work on", () => {
    const best = build(makeAnswers(skillsAt(true)));
    expect(best.skills.score).toBe(100);
    expect(best.skills.strengths).toHaveLength(12);
    expect(best.skills.growth).toHaveLength(0);

    const worst = build(makeAnswers(skillsAt(false)));
    expect(worst.skills.score).toBe(0);
    expect(worst.skills.growth.map((s) => s.label)).toContain(SKILL_LABELS.conflict_resolution_06);
  });

  it("has no skills score with too few skill answers", () => {
    const kept = [...SKILL_QUESTIONS].slice(0, MIN_SKILL_ANSWERS - 1);
    const answers = makeAnswers(Object.fromEntries([...SKILL_QUESTIONS].filter((id) => !kept.includes(id)).map((id) => [id, undefined])));
    expect(build(answers).skills.score).toBeNull();
  });

  it("leaves neutral answers out of the preference profile", () => {
    const profile = build(makeAnswers({ lifestyle_03: 5, lifestyle_01: 2 }));
    const lifestyle = profile.categories.find((c) => c.category === "lifestyle")!;
    expect(lifestyle.leanings.map((l) => [l.questionId, l.answer, l.strong])).toEqual([
      ["lifestyle_01", "Disagree", false],
      ["lifestyle_03", "Strongly agree", true],
    ]);
  });

  it("turns children, values and family answers into must-haves, not penalties", () => {
    const ids = (a: AnswerSet, mode?: RelationshipType) => build(a, mode).mustHaves.map((m) => m.id);
    expect(build(makeAnswers()).mustHaves[0].text).toBe("You'd like children (ideally two), and a partner who wants them too.");
    expect(build(makeAnswers({ children_05: "none" })).mustHaves[0].text).toBe("You don't want children.");
    expect(ids(makeAnswers({ core_values_02: 5, family_04: 4, core_values_03: 4, children_06: 5 }))).toEqual([
      "children",
      "parenting",
      "shared_values",
      "shared_faith",
      "family_first",
    ]);
    expect(ids(makeAnswers({ core_values_02: 5, family_04: 5 }), "platonic")).toEqual(["shared_values"]);
  });

  it("skips children in friendships and uses friendship wording", () => {
    const profile = build(makeAnswers({ social_life_01: 5 }), "platonic");
    expect(profile.categories.map((c) => c.category)).not.toContain("children");
    expect(profile.coverage).toBe(100);
    const question = QUESTIONS.find((q) => q.id === "social_life_01")!;
    const leaning = profile.categories.flatMap((c) => c.leanings).find((l) => l.questionId === "social_life_01")!;
    expect(leaning.text).toBe(question.platonicText ?? question.text);
  });

  it("ignores invalid answers", () => {
    const profile = build(makeAnswers({ lifestyle_03: 9, money_01: "other", conflict_resolution_06: "x" }));
    expect(profile.coverage).toBe(96);
    expect(profile.skills.answered).toBe(11);
    expect(profile.categories.flatMap((c) => c.leanings).map((l) => l.questionId)).not.toContain("money_01");
  });
});
