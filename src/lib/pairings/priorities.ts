// Topics a person marks as very important for their matches. Pure helpers.
// Which topics a person picked is private: matches combine both people's
// picks and never store or show who picked what.
import type { AssessmentCategory } from "@/types";
import { CATEGORY_ORDER } from "@/lib/assessment/questions";
import { MAX_PRIORITIES, PRIORITY_MULTIPLIER } from "./matching-config";

/** Valid, de-duplicated picks in assessment order, or null when the input is invalid. */
export function normalizePriorities(input: unknown): AssessmentCategory[] | null {
  if (!Array.isArray(input) || input.some((c) => typeof c !== "string" || !CATEGORY_ORDER.includes(c as AssessmentCategory))) {
    return null;
  }
  const picked = CATEGORY_ORDER.filter((c) => input.includes(c));
  return picked.length <= MAX_PRIORITIES ? picked : null;
}

/**
 * Multiplier for a category's weight: each person contributes 1, or
 * PRIORITY_MULTIPLIER if they picked it, and the two are averaged.
 */
export function priorityWeight(category: AssessmentCategory, a: readonly string[], b: readonly string[]): number {
  const one = (picks: readonly string[]) => (picks.includes(category) ? PRIORITY_MULTIPLIER : 1);
  return (one(a) + one(b)) / 2;
}
