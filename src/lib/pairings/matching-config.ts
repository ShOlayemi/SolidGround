// ──────────────────────────────────────────────────────────────
// SolidGround AI — Alignment Match rules (version 2)
// ──────────────────────────────────────────────────────────────
// How each assessment question counts when two people are compared. Anything
// not listed here is a preference: closer answers score higher.

/**
 * Stored with every match so old scores can be told apart from new ones.
 * 2: answers compared question by question. 3: plus each person's priorities.
 */
export const MATCH_VERSION = 3;

/** Most topics one person can mark as very important. */
export const MAX_PRIORITIES = 3;

/** How much more a topic counts when one person marks it very important. */
export const PRIORITY_MULTIPLIER = 2;

/** Below this share of questions answered by BOTH people there is no score. */
export const MIN_COVERAGE = 70;

/** Highest overall score when two people want opposite things about children. */
export const CONFLICT_CAP = 44;

/** Highest overall score with a serious concern: just below "Strong". */
export const CONCERN_CAP = 69;

/** Highest children score when they want opposite things. */
export const CHILDREN_CONFLICT_CATEGORY_CAP = 20;

/** Categories below this become topics to discuss. */
export const DISCUSS_BELOW = 50;

/**
 * Relationship skills: scored by how healthy both answers are, because sharing
 * a bad habit is not a match. Direction comes from SCORING_CONFIG.
 */
export const SKILL_QUESTIONS: ReadonlySet<string> = new Set([
  "communication_02",
  "communication_05",
  "communication_06",
  "conflict_resolution_02",
  "conflict_resolution_03",
  "conflict_resolution_04",
  "conflict_resolution_05",
  "conflict_resolution_06",
  "conflict_resolution_07",
  "career_08",
  "health_wellness_07",
  "personal_growth_03",
]);

/**
 * Openness to something (relocating, a prenup, ...): not scored, because
 * different answers are not a disagreement.
 */
export const OPENNESS_QUESTIONS: ReadonlySet<string> = new Set([
  "lifestyle_08",
  "money_05",
  "money_08",
  "career_03",
  "career_07",
  "family_05",
  "children_04",
  "social_life_05",
]);

/** Choice questions whose options sit on a scale (0–1). */
export const CHOICE_POSITIONS: Readonly<Record<string, Record<string, number>>> = {
  social_life_04: { quiet: 0, balanced: 0.5, active: 1, adventuring: 1 },
  health_wellness_06: { not_focus: 0, basics: 1 / 3, moderate: 2 / 3, proactive: 1 },
};
