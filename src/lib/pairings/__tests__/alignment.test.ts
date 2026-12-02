// ──────────────────────────────────────────────────────────────
// SolidGround AI — Alignment Match (version 2) unit tests
// ──────────────────────────────────────────────────────────────
import { describe, it, expect } from "vitest";
import type { RelationshipType } from "@/types";
import { buildMatch, generateConversationGuides, type Match } from "../alignment";
import { conflictText, isCurrentMatch } from "../display";
import {
  CHOICE_POSITIONS,
  CONCERN_CAP,
  CONFLICT_CAP,
  OPENNESS_QUESTIONS,
  SKILL_QUESTIONS,
} from "../matching-config";
import { QUESTIONS, getQuestionById, isValidQuestionId } from "@/lib/assessment/questions";
import { makeAnswers, makeBlueprintResults, type AnswerSet } from "@/lib/__tests__/helpers/blueprintFixture";

function match(a: AnswerSet, b: AnswerSet, mode: RelationshipType = "romantic"): Match {
  const side = (id: string, answers: AnswerSet) => ({
    results: makeBlueprintResults(id, `session-${id}`),
    answers: new Map(Object.entries(answers)),
  });
  return buildMatch(mode, side("a", a), side("b", b));
}
const overall = (m: Match) => m.alignment.overallAlignment;
const category = (m: Match, id: string) => m.alignment.categoryAlignments.find((c) => c.categoryId === id);
const conflict = (m: Match, id: string) => m.report?.potentialConflicts.find((c) => c.categoryId === id);
const differences = (m: Match) => m.report?.dealBreakerIntersections.map((d) => d.categoryId);

const NO_CHILDREN = { children_05: "none", children_01: 1, children_04: 5, children_02: 1, children_07: 1 };
const POOR_CONFLICT = {
  conflict_resolution_02: 1,
  conflict_resolution_03: 5,
  conflict_resolution_04: 1,
  conflict_resolution_05: 1,
  conflict_resolution_06: 5,
  conflict_resolution_07: 1,
};

describe("question groups", () => {
  it("cover the whole bank with valid, separate ids", () => {
    const listed = [...SKILL_QUESTIONS, ...OPENNESS_QUESTIONS];
    expect(listed.filter((id) => !isValidQuestionId(id))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
    expect([SKILL_QUESTIONS.size, OPENNESS_QUESTIONS.size, QUESTIONS.length]).toEqual([12, 8, 88]);
  });

  it("place every option of a scaled choice question", () => {
    for (const [id, positions] of Object.entries(CHOICE_POSITIONS)) {
      expect(Object.keys(positions).sort()).toEqual(getQuestionById(id)!.options!.map((o) => o.value).sort());
    }
  });
});

describe("comparing answers", () => {
  it("scores identical healthy answers as strong", () => {
    expect(overall(match(makeAnswers(), makeAnswers()))).toBeGreaterThanOrEqual(90);
  });

  it("does not let opposite answers cancel out", () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `lifestyle_0${n}`);
    const set = (odd: number, even: number) => makeAnswers(Object.fromEntries(ids.map((id, i) => [id, i % 2 ? odd : even])));
    const m = match(set(1, 5), set(5, 1));
    expect(category(m, "lifestyle")?.alignment).toBe(14);
    expect(category(m, "lifestyle")?.divergentAreas).toEqual(ids);
    expect(conflict(m, "lifestyle")?.severity).toBe("high");
  });

  it("is symmetric", () => {
    const a = makeAnswers({ lifestyle_01: 5, family_04: 5, core_values_03: 1, money_01: "advisor" });
    const b = makeAnswers({ lifestyle_01: 1, family_04: 1, core_values_03: 5, ...NO_CHILDREN });
    const [ab, ba] = [match(a, b), match(b, a)];
    expect(overall(ab)).toBe(overall(ba));
    expect(ab.report?.potentialConflicts).toEqual(ba.report?.potentialConflicts);
    expect(ab.report?.dealBreakerIntersections).toEqual(ba.report?.dealBreakerIntersections);
  });

  it("ignores openness questions", () => {
    const m = match(makeAnswers({ lifestyle_08: 5, money_05: 5 }), makeAnswers({ lifestyle_08: 1, money_05: 1 }));
    expect(overall(m)).toBe(overall(match(makeAnswers(), makeAnswers())));
  });

  it("lists shared agreement, and never a negatively worded skill", () => {
    const answers = makeAnswers({ lifestyle_01: 5, conflict_resolution_03: 1, conflict_resolution_06: 5 });
    const m = match(answers, answers);
    expect(category(m, "lifestyle")?.sharedStrengths).toContain("lifestyle_01");
    expect(category(m, "conflict_resolution")?.sharedStrengths).not.toContain("conflict_resolution_03");
    expect(category(m, "conflict_resolution")?.sharedStrengths).not.toContain("conflict_resolution_06");
  });
});

describe("children", () => {
  it("limits the score when one wants children and the other does not", () => {
    const m = match(makeAnswers(), makeAnswers(NO_CHILDREN));
    expect(overall(m)).toBe(CONFLICT_CAP);
    expect(category(m, "children")?.alignment).toBe(20);
    expect(conflict(m, "children")?.severity).toBe("high");
    expect(differences(m)).toEqual(["children"]);
  });

  it("only suggests talking when the one who wants children is comfortable without", () => {
    const m = match(makeAnswers({ children_04: 4 }), makeAnswers(NO_CHILDREN));
    expect(overall(m)).toBeGreaterThan(CONCERN_CAP);
    expect(conflict(m, "children")).toBeDefined();
    expect(differences(m)).toEqual([]);
  });

  it("does not guess when comfort was not answered", () => {
    expect(differences(match(makeAnswers({ children_04: undefined }), makeAnswers(NO_CHILDREN)))).toEqual([]);
  });

  it("does not flag two people who both want none", () => {
    const m = match(makeAnswers(NO_CHILDREN), makeAnswers(NO_CHILDREN));
    expect(category(m, "children")?.alignment).toBe(100);
    expect(conflict(m, "children")).toBeUndefined();
  });

  it("suggests talking when someone is undecided", () => {
    for (const other of [makeAnswers(), makeAnswers(NO_CHILDREN)]) {
      const m = match(makeAnswers({ children_05: "undecided" }), other);
      expect(conflict(m, "children")).toBeDefined();
      expect(differences(m)).toEqual([]);
    }
  });

  it("is ignored in friendships", () => {
    const m = match(makeAnswers(), makeAnswers(NO_CHILDREN), "platonic");
    expect(category(m, "children")).toBeUndefined();
    expect(overall(m)).toBeGreaterThan(CONCERN_CAP);
    expect(m.alignment.coverage).toBe(100);
  });
});

describe("other limits and topics", () => {
  it("does not reward sharing poor conflict skills", () => {
    const m = match(makeAnswers(POOR_CONFLICT), makeAnswers(POOR_CONFLICT));
    expect(overall(m)).toBe(CONCERN_CAP);
    expect(category(m, "conflict_resolution")?.alignment).toBe(14);
    expect(m.report?.growthOpportunities).toMatchObject([{ categoryId: "conflict_resolution", type: "shared" }]);
  });

  it("makes one person's poor conflict skills a topic, not a limit", () => {
    const m = match(makeAnswers(), makeAnswers(POOR_CONFLICT));
    expect(overall(m)).toBeGreaterThan(CONCERN_CAP);
    expect(conflict(m, "conflict_resolution")).toBeDefined();
    expect(differences(m)).toEqual([]);
  });

  const values = (flip: boolean, required: number) =>
    makeAnswers({
      ...Object.fromEntries([1, 3, 4, 5, 6, 7, 8].map((n, i) => [`core_values_0${n}`, (i % 2 === 0) === flip ? 5 : 1])),
      core_values_02: required,
    });

  it("limits opposed values only when someone requires shared values", () => {
    expect(overall(match(values(true, 5), values(false, 3)))).toBe(CONCERN_CAP);
    expect(differences(match(values(true, 3), values(false, 3)))).toEqual([]);
  });

  it("does not flag two people who both require shared values and share them", () => {
    const answers = makeAnswers({ core_values_02: 5 });
    expect(differences(match(answers, answers))).toEqual([]);
  });

  it("raises family-first differences without limiting the score", () => {
    const m = match(makeAnswers({ family_04: 5, family_07: 2 }), makeAnswers({ family_04: 2, family_07: 4 }));
    expect(conflict(m, "family")).toBeDefined();
    expect(differences(m)).toEqual([]);
  });

  it("raises a difference in how much faith matters", () => {
    expect(conflict(match(makeAnswers({ core_values_03: 5 }), makeAnswers({ core_values_03: 2 })), "core_values")?.description).toContain("faith");
  });
});

describe("missing answers", () => {
  const only = (keep: (index: number) => boolean) =>
    Object.fromEntries(Object.entries(makeAnswers()).filter((_, i) => keep(i)));

  it("gives no score when too few questions are shared", () => {
    for (const answers of [{}, only((i) => i % 2 === 0)]) {
      const m = match(answers, makeAnswers());
      expect(overall(m)).toBeNull();
      expect(m.report).toBeNull();
      expect(m.alignment.categoryAlignments).toEqual([]);
    }
  });

  it("scores at 70% and not just below", () => {
    const compared = QUESTIONS.filter((q) => !OPENNESS_QUESTIONS.has(q.id)).map((q) => q.id);
    const first = (n: number) => makeAnswers(Object.fromEntries(compared.slice(n).map((id) => [id, undefined])));
    expect(overall(match(first(56), makeAnswers()))).not.toBeNull(); // 56 of 80
    expect(overall(match(first(55), makeAnswers()))).toBeNull();
  });

  it("leaves unanswered questions out instead of counting them as neutral", () => {
    const m = match(makeAnswers({ lifestyle_01: undefined, lifestyle_02: undefined }), makeAnswers());
    expect(category(m, "lifestyle")?.alignment).toBe(100);
    expect(m.alignment.coverage).toBe(97); // 78 of 80
  });

  it("leaves out a category with fewer than half its questions", () => {
    const missing = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`social_life_0${n}`, undefined]));
    expect(category(match(makeAnswers(missing), makeAnswers()), "social_life")).toBeUndefined();
  });

  it("treats invalid answers as unanswered", () => {
    const m = match(makeAnswers({ lifestyle_01: 9, lifestyle_02: "5", social_life_04: "moon", money_02: 2.5 }), makeAnswers());
    expect(m.alignment.coverage).toBe(95); // 76 of 80
  });
});

describe("privacy", () => {
  it("never says which person a difference comes from", () => {
    const a = makeAnswers({ ...POOR_CONFLICT, core_values_02: 5, family_04: 5, family_07: 2 });
    const { report } = match(a, makeAnswers({ ...NO_CHILDREN, family_04: 1, family_07: 5 }));
    expect(report!.potentialConflicts.length).toBeGreaterThan(2);
    for (const c of report!.potentialConflicts) {
      expect(c.inviterStance).toBe(c.inviteeStance);
      expect(c.description).not.toMatch(/\d|inviter|invitee/);
    }
    for (const d of report!.dealBreakerIntersections) {
      expect([d.inviterTriggered, d.inviteeTriggered, d.bothTriggered]).toEqual([true, true, true]);
    }
  });

  it("hides scores written into older reports", () => {
    const item = { ...match(makeAnswers(), makeAnswers(NO_CHILDREN)).report!.potentialConflicts[0], description: "one scores 90 while the other scores 30." };
    expect(conflictText(item, false)).not.toMatch(/\d/);
    expect(isCurrentMatch({ overallAlignment: 80, categoryAlignments: [], createdAt: "" })).toBe(false);
    expect(isCurrentMatch(match(makeAnswers(), makeAnswers()).alignment)).toBe(true);
  });
});

describe("conversation guides", () => {
  it("has one guide per conflict, at most one per category", () => {
    const { report } = match(makeAnswers({ core_values_03: 5 }), makeAnswers({ ...NO_CHILDREN, core_values_03: 1 }));
    const ids = report!.potentialConflicts.map((c) => c.categoryId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(report!.conversationGuides.map((g) => g.categoryId)).toEqual(ids);
    expect(report!.conversationGuides.every((g) => g.prompts.length > 0)).toBe(true);
  });

  it("falls back to generic prompts", () => {
    const [guide] = generateConversationGuides([
      { categoryId: "core_values", categoryName: "Core Values", severity: "low", type: "lifestyle_gap", description: "", inviterStance: "", inviteeStance: "" },
    ]);
    expect(guide.prompts[0]).toContain("matters most");
  });
});
