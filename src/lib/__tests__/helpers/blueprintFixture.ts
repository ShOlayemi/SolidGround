// ──────────────────────────────────────────────────────────────
// SolidGround AI — Blueprint Fixture Builders
// ──────────────────────────────────────────────────────────────
// Shared helpers for unit + integration tests: build valid
// BlueprintResults objects from a per-category score map.
// ──────────────────────────────────────────────────────────────
import type {
  BlueprintResults,
  CategoryResult,
} from "@/lib/scoring/types";
import type { AssessmentCategory } from "@/types";
import { CATEGORY_LABELS, CATEGORY_ORDER, QUESTIONS, getQuestionById } from "@/lib/assessment/questions";
import { getScoringConfig } from "@/lib/scoring/scoring-config";
import { SKILL_QUESTIONS } from "@/lib/pairings/matching-config";

export function makeCategoryResult(
  category: AssessmentCategory,
  score: number,
  overrides: Partial<CategoryResult> = {},
): CategoryResult {
  return {
    category,
    label: CATEGORY_LABELS[category] ?? category,
    score,
    confidence: 90,
    strengths: [],
    growthAreas: [],
    dealBreakerTriggered: false,
    questionScores: {},
    ...overrides,
  };
}

/**
 * Build a full 12-category BlueprintResults.
 * scores: categoryId → 0..100. Missing categories default to 50.
 */
export function makeBlueprintResults(
  userId: string,
  sessionId: string,
  scores: Partial<Record<AssessmentCategory, number>> = {},
  overrides: Partial<BlueprintResults> = {},
): BlueprintResults {
  const categoryResults: CategoryResult[] = CATEGORY_ORDER.map((cat) =>
    makeCategoryResult(cat, scores[cat] ?? 50),
  );
  const overallScore = Math.round(
    categoryResults.reduce((sum, c) => sum + c.score, 0) / categoryResults.length,
  );
  return {
    sessionId,
    userId,
    categoryResults,
    overallScore,
    overallConfidence: 90,
    completedAt: "2026-08-01T00:00:00.000Z",
    ...overrides,
  };
}

/** Make a BlueprintResults with a deal-breaker flagged in a category. */
export function makeBlueprintWithDealBreaker(
  userId: string,
  sessionId: string,
  category: AssessmentCategory,
  score = 30,
): BlueprintResults {
  const results = makeBlueprintResults(userId, sessionId, { [category]: score });
  const target = results.categoryResults.find((c) => c.category === category);
  if (target) {
    target.dealBreakerTriggered = true;
    target.score = score;
  }
  return results;
}

/** questionId → answer; undefined means unanswered. */
export type AnswerSet = Record<string, number | string | undefined>;

const CHOICES: AnswerSet = {
  money_01: "joint",
  children_05: "two",
  health_wellness_06: "moderate",
  social_life_04: "balanced",
};

/** Answers to all 88 questions: neutral preferences, healthy skills, wants two children. */
export function makeAnswers(overrides: AnswerSet = {}): AnswerSet {
  const answers: AnswerSet = Object.fromEntries(
    QUESTIONS.map((q) => [
      q.id,
      q.type !== "likert_5"
        ? CHOICES[q.id]
        : SKILL_QUESTIONS.has(q.id)
          ? getScoringConfig(q.id)?.direction === "negative" ? 2 : 4
          : 3,
    ]),
  );
  return { ...answers, children_01: 4, children_04: 2, ...overrides };
}

/** The same answers as assessment_answers rows. */
export function makeAnswerRows(sessionId: string, overrides: AnswerSet = {}) {
  return Object.entries(makeAnswers(overrides))
    .filter(([, answer]) => answer !== undefined)
    .map(([question_id, answer]) => ({
      session_id: sessionId,
      question_id,
      category: getQuestionById(question_id)?.category,
      answer,
    }));
}

/** All 12 category IDs. */
export { CATEGORY_ORDER };
