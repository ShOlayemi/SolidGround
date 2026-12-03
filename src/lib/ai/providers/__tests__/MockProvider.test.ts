// ──────────────────────────────────────────────────────────────
// SolidGround AI — MockProvider Unit Tests
// ──────────────────────────────────────────────────────────────
// Verifies the Mock AI provider produces realistic, deterministic,
// data-grounded insights from a version 2 Blueprint, and never scores
// preferences.
// ──────────────────────────────────────────────────────────────

import { describe, it, expect } from "vitest";
import { MockProvider } from "../MockProvider";
import type { AIInsights, RelationshipType } from "@/types";
import { buildBlueprintProfile } from "@/lib/scoring/profile";
import { SKILL_QUESTIONS } from "@/lib/pairings/matching-config";
import { getScoringConfig } from "@/lib/scoring/scoring-config";
import { makeAnswers, type AnswerSet } from "@/lib/__tests__/helpers/blueprintFixture";

const profileOf = (answers: AnswerSet, mode: RelationshipType = "romantic") =>
  buildBlueprintProfile({ sessionId: "session-1", mode, answers: new Map(Object.entries(answers).filter(([, v]) => v !== undefined)) });

/** Every skill answered at one level: 5 healthy, 3 middle, 1 unhealthy. */
const skills = (level: 1 | 3 | 5): AnswerSet =>
  Object.fromEntries([...SKILL_QUESTIONS].map((id) => [id, getScoringConfig(id)?.direction === "negative" ? 6 - level : level]));

const HIGH = profileOf(makeAnswers(skills(5)));
const MODERATE = profileOf(makeAnswers(skills(3)));
const DEVELOPING = profileOf(makeAnswers(skills(1)));

const BANNED = /\b(lorem|ipsum|mock|dummy|placeholder|test)\b/i;

function allInsightText(insights: AIInsights): string {
  return JSON.stringify(insights);
}

describe("MockProvider", () => {
  const provider = new MockProvider();

  it("populates every section with substantive content", async () => {
    for (const profile of [HIGH, MODERATE, DEVELOPING]) {
      const insights = await provider.generateInsights(profile);
      expect(insights.sessionId).toBe("session-1");
      expect(BANNED.test(allInsightText(insights))).toBe(false);
      for (const key of ["personalStrengths", "growthOpportunities", "reflectionQuestions", "communicationRecommendations"] as const) {
        expect(insights[key].length).toBeGreaterThanOrEqual(3);
        for (const item of insights[key]) expect(item.length).toBeGreaterThan(20);
      }
      expect(insights.blueprintSummary.split("\n\n")).toHaveLength(3);
    }
  });

  it("sets readiness from the skills score only", async () => {
    expect((await provider.generateInsights(HIGH)).relationshipReadiness.level).toBe("High");
    expect((await provider.generateInsights(MODERATE)).relationshipReadiness.level).toBe("Moderate");
    expect((await provider.generateInsights(DEVELOPING)).relationshipReadiness.level).toBe("Developing");
  });

  it("only ever quotes the skills score", async () => {
    for (const profile of [HIGH, DEVELOPING, profileOf(makeAnswers({ lifestyle_03: 5, money_02: 1 }))]) {
      const text = allInsightText(await provider.generateInsights(profile));
      const quoted = [...text.matchAll(/(\d+)\/100/g)].map((m) => Number(m[1]));
      expect(quoted.length).toBeGreaterThan(0);
      expect(new Set(quoted)).toEqual(new Set([profile.skills.score]));
    }
  });

  it("names real skills and must-haves", async () => {
    const insights = await provider.generateInsights(profileOf(makeAnswers({ ...skills(5), children_05: "none" })));
    expect(insights.personalStrengths[0]).toContain(HIGH.skills.strengths[0].label);
    expect(insights.blueprintSummary).toContain("don't want children");
    expect((await provider.generateInsights(DEVELOPING)).growthOpportunities[0]).toContain(DEVELOPING.skills.growth[0].label);
  });

  it("handles a Blueprint without a skills score", async () => {
    const noSkills = profileOf(makeAnswers(Object.fromEntries([...SKILL_QUESTIONS].map((id) => [id, undefined]))));
    expect(noSkills.skills.score).toBeNull();
    const insights = await provider.generateInsights(noSkills);
    expect(insights.relationshipReadiness.level).toBe("Moderate");
    expect(insights.blueprintSummary).toContain("enough answers");
    expect(insights.blueprintSummary).not.toMatch(/\d+\/100/);
  });

  it("uses friendship language in friendships", async () => {
    const insights = await provider.generateInsights(profileOf(makeAnswers(skills(3)), "platonic"), "platonic");
    expect(allInsightText(insights)).not.toMatch(/\bpartner/i);
  });

  it("is deterministic", async () => {
    expect(await provider.generateInsights(MODERATE)).toEqual(await provider.generateInsights(MODERATE));
  });
});
