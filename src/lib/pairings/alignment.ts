// ──────────────────────────────────────────────────────────────
// SolidGround AI — Pairwise Alignment Match (version 3)
// ──────────────────────────────────────────────────────────────
// Compares two people's answers question by question; see README.md.
// Pure data transformation — no database calls, no side effects.
//
// Nothing here may reveal which person gave which answer: both partners read
// the whole result.
// ──────────────────────────────────────────────────────────────

import type { BlueprintResults } from "@/lib/scoring/types";
import type {
  AlignmentResults,
  AssessmentCategory,
  AssessmentQuestion,
  CategoryAlignment,
  ComparisonReport,
  ConflictItem,
  ConversationGuide,
  DealBreakerIntersection,
  GrowthOpportunity,
  RelationshipType,
} from "@/types";
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  getQuestionById,
  getQuestionsByCategory,
} from "@/lib/assessment/questions";
import { getScoringConfig } from "@/lib/scoring/scoring-config";
import { scoreQuestion } from "@/lib/scoring/engine";
import { DEFAULT_WEIGHTS } from "@/lib/scoring/weights";
import { relationshipLabel } from "@/lib/mode";
import {
  CHILDREN_CONFLICT_CATEGORY_CAP,
  CHOICE_POSITIONS,
  CONCERN_CAP,
  CONFLICT_CAP,
  DISCUSS_BELOW,
  MATCH_VERSION,
  MIN_COVERAGE,
  OPENNESS_QUESTIONS,
  SKILL_QUESTIONS,
} from "./matching-config";
import { priorityWeight } from "./priorities";

/** questionId → raw answer. */
export type Answers = ReadonlyMap<string, unknown>;

export interface MatchSide {
  results: BlueprintResults;
  answers: Answers;
  /** Categories this person marked very important. Never stored in the result. */
  priorities?: readonly string[];
}

export interface Match {
  alignment: AlignmentResults;
  /** null when there are too few shared answers to score. */
  report: Omit<ComparisonReport, "pairingId"> | null;
}

// ── Reading answers ───────────────────────────────────────────

/** A usable answer, or undefined when missing or not valid for the question. */
function validAnswer(question: AssessmentQuestion, answers: Answers): number | string | undefined {
  const answer = answers.get(question.id);
  if (question.type === "likert_5") {
    return typeof answer === "number" && Number.isInteger(answer) && answer >= 1 && answer <= 5
      ? answer
      : undefined;
  }
  return typeof answer === "string" && question.options?.some((o) => o.value === answer)
    ? answer
    : undefined;
}

/** A valid 1–5 answer by question id. */
function likert(answers: Answers, questionId: string): number | undefined {
  const question = getQuestionById(questionId);
  const answer = question && validAnswer(question, answers);
  return typeof answer === "number" ? answer : undefined;
}

/** How healthy a skill answer is, 0–100. */
function skillHealth(questionId: string, answer: number): number {
  const config = getScoringConfig(questionId);
  return config ? scoreQuestion(config, answer) : 50;
}

type ChildrenWish = "yes" | "no" | "undecided";

function childrenWish(answers: Answers): ChildrenWish | undefined {
  const question = getQuestionById("children_05");
  const answer = question && validAnswer(question, answers);
  if (answer === undefined) return undefined;
  return answer === "none" ? "no" : answer === "undecided" ? "undecided" : "yes";
}

/** Whether one person answered enough of the scored questions to be matched. */
export function hasEnoughAnswers(mode: RelationshipType, answers: Answers): boolean {
  const questions = CATEGORY_ORDER.filter((c) => mode !== "platonic" || c !== "children")
    .flatMap(getQuestionsByCategory)
    .filter((q) => !OPENNESS_QUESTIONS.has(q.id));
  const answered = questions.filter((q) => validAnswer(q, answers) !== undefined).length;
  return 100 * answered >= MIN_COVERAGE * questions.length;
}

// ── Comparing answers ─────────────────────────────────────────

const CHILDREN_COUNT: Record<string, number> = { one: 1, two: 2, three_plus: 3 };

/** How well two valid answers fit together, 0–100. */
function compareAnswers(questionId: string, a: number | string, b: number | string): number {
  if (typeof a === "number" && typeof b === "number") {
    return SKILL_QUESTIONS.has(questionId)
      ? (skillHealth(questionId, a) + skillHealth(questionId, b)) / 2
      : 100 - 25 * Math.abs(a - b);
  }
  if (a === b) return 100;
  if (questionId === "children_05") {
    if (a === "undecided" || b === "undecided") return 50;
    if (a === "none" || b === "none") return 0;
    return 100 - 25 * Math.abs(CHILDREN_COUNT[a] - CHILDREN_COUNT[b]);
  }
  const positions = CHOICE_POSITIONS[questionId];
  return positions ? 100 * (1 - Math.abs(positions[a] - positions[b])) : 50;
}

interface CategoryComparison {
  /** Exact score, or null when fewer than half the questions can be compared. */
  score: number | null;
  compared: number;
  total: number;
  sharedStrengths: string[];
  divergentAreas: string[];
}

function compareCategory(category: AssessmentCategory, a: Answers, b: Answers): CategoryComparison {
  const questions = getQuestionsByCategory(category).filter((q) => !OPENNESS_QUESTIONS.has(q.id));
  const sharedStrengths: string[] = [];
  const divergentAreas: string[] = [];
  let sum = 0;
  let compared = 0;

  for (const question of questions) {
    const answerA = validAnswer(question, a);
    const answerB = validAnswer(question, b);
    if (answerA === undefined || answerB === undefined) continue;

    const score = compareAnswers(question.id, answerA, answerB);
    sum += score;
    compared++;

    if (SKILL_QUESTIONS.has(question.id)) {
      // Listing a weak or negatively worded skill would misread as a strength
      // or point at one person, so only shared positive skills are listed.
      if (Number(answerA) >= 4 && Number(answerB) >= 4 && skillHealth(question.id, 5) === 100) {
        sharedStrengths.push(question.id);
      }
    } else if (score <= 25) {
      divergentAreas.push(question.id);
    } else if (typeof answerA === "number" && typeof answerB === "number" && answerA >= 4 && answerB >= 4) {
      sharedStrengths.push(question.id);
    }
  }

  return {
    score: compared > 0 && compared * 2 >= questions.length ? sum / compared : null,
    compared,
    total: questions.length,
    sharedStrengths,
    divergentAreas,
  };
}

// ── Rules that look at specific answers ───────────────────────

interface Topic {
  categoryId: AssessmentCategory;
  /** Highest overall score allowed, when this limits it. */
  cap?: number;
  description: string;
}

function findTopics(
  mode: RelationshipType,
  a: Answers,
  b: Answers,
  scores: ReadonlyMap<AssessmentCategory, number | null>,
): Topic[] {
  const topics: Topic[] = [];

  const wishA = childrenWish(a);
  const wishB = childrenWish(b);
  if (mode === "romantic" && wishA && wishB && wishA !== wishB) {
    const wanting = wishA === "yes" ? a : b;
    const comfortable = likert(wanting, "children_04");
    const opposite = wishA !== "undecided" && wishB !== "undecided";
    topics.push(
      opposite && comfortable !== undefined && comfortable <= 3
        ? { categoryId: "children", cap: CONFLICT_CAP, description: "You want different things when it comes to having children." }
        : { categoryId: "children", description: "Talk about whether you both want children." },
    );
  }

  const coreScore = scores.get("core_values");
  const requiresSharedValues = [a, b].some((x) => (likert(x, "core_values_02") ?? 0) >= 4);
  if (coreScore != null && coreScore < DISCUSS_BELOW && requiresSharedValues) {
    topics.push({
      categoryId: "core_values",
      cap: CONCERN_CAP,
      description: "Your core values differ a lot, and sharing values matters to at least one of you.",
    });
  } else {
    const faithA = likert(a, "core_values_03");
    const faithB = likert(b, "core_values_03");
    if (faithA !== undefined && faithB !== undefined && Math.abs(faithA - faithB) >= 3) {
      topics.push({ categoryId: "core_values", description: "Talk about how much shared faith or spirituality matters to each of you." });
    }
  }

  const conflictScore = scores.get("conflict_resolution");
  if (conflictScore != null && conflictScore < 40) {
    topics.push({
      categoryId: "conflict_resolution",
      cap: CONCERN_CAP,
      description: "Handling disagreements may need work before this feels easy.",
    });
  }

  const familyFirst = (x: Answers, y: Answers) =>
    (likert(x, "family_04") ?? 0) >= 4 && (likert(y, "family_04") ?? 5) <= 2 && (likert(y, "family_07") ?? 0) >= 4;
  if (familyFirst(a, b) || familyFirst(b, a)) {
    topics.push({ categoryId: "family", description: "Talk about how you balance your own household and wider family." });
  }

  return topics;
}

// ── Report sections ───────────────────────────────────────────

/** Map category IDs to their conflict type classification. */
const CONFLICT_TYPE_MAP: Record<AssessmentCategory, ConflictItem["type"]> = {
  core_values: "value_clash",
  conflict_resolution: "value_clash",
  lifestyle: "lifestyle_gap",
  social_life: "lifestyle_gap",
  health_wellness: "lifestyle_gap",
  communication: "communication_mismatch",
  long_term_vision: "vision_difference",
  career: "vision_difference",
  money: "vision_difference",
  family: "vision_difference",
  children: "vision_difference",
  personal_growth: "vision_difference",
};

/** Required by the stored shape; must not describe either person's answers. */
const NEUTRAL_STANCE = "Worth discussing together.";

function conflictSeverity(score: number, cap?: number): ConflictItem["severity"] {
  if (cap === CONFLICT_CAP || score < 25) return "high";
  if (cap !== undefined || score < 40) return "medium";
  return "low";
}

/** At most one item per category, so Journey gets one topic per category. */
function buildConflicts(
  scores: ReadonlyMap<AssessmentCategory, number | null>,
  topics: Topic[],
): ConflictItem[] {
  const conflicts: ConflictItem[] = [];
  for (const categoryId of CATEGORY_ORDER) {
    const score = scores.get(categoryId) ?? null;
    const topic = topics.find((t) => t.categoryId === categoryId);
    if (!topic && (score === null || score >= DISCUSS_BELOW)) continue;

    const categoryName = CATEGORY_LABELS[categoryId];
    conflicts.push({
      categoryId,
      categoryName,
      severity: conflictSeverity(score ?? 100, topic?.cap),
      type: CONFLICT_TYPE_MAP[categoryId],
      description:
        topic?.description ??
        (categoryId === "conflict_resolution"
          ? "Handling disagreements is worth working on together."
          : `You see ${categoryName.toLowerCase()} differently in several ways.`),
      inviterStance: NEUTRAL_STANCE,
      inviteeStance: NEUTRAL_STANCE,
    });
  }
  return conflicts;
}

/** Categories with enough skill questions to say something about growth. */
const GROWTH_CATEGORIES: AssessmentCategory[] = ["communication", "conflict_resolution"];

/** Average skill health for one person, or null with fewer than 2 answers. */
function averageSkill(category: AssessmentCategory, answers: Answers): number | null {
  const values = getQuestionsByCategory(category)
    .filter((q) => SKILL_QUESTIONS.has(q.id))
    .map((q) => ({ id: q.id, answer: likert(answers, q.id) }))
    .flatMap(({ id, answer }) => (answer === undefined ? [] : [skillHealth(id, answer)]));
  return values.length >= 2 ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

function findGrowthOpportunities(mode: RelationshipType, inviter: MatchSide, invitee: MatchSide): GrowthOpportunity[] {
  const opportunities: GrowthOpportunity[] = [];
  for (const categoryId of GROWTH_CATEGORIES) {
    const a = averageSkill(categoryId, inviter.answers);
    const b = averageSkill(categoryId, invitee.answers);
    if (a === null || b === null) continue;

    const shared = a <= 40 && b <= 40;
    const complementary = Math.max(a, b) >= 70 && Math.min(a, b) <= 40;
    if (!shared && !complementary) continue;

    const categoryName = CATEGORY_LABELS[categoryId];
    opportunities.push({
      categoryId,
      categoryName,
      type: shared ? "shared" : "complementary",
      description: shared
        ? `You both have room to grow in ${categoryName.toLowerCase()}. Working on this together can strengthen your ${relationshipLabel(mode)}.`
        : `You bring different strengths to ${categoryName.toLowerCase()}. One of you can support the other's growth in this area.`,
      inviterScore: categoryScore(inviter.results, categoryId),
      inviteeScore: categoryScore(invitee.results, categoryId),
    });
  }
  return opportunities;
}

function categoryScore(results: BlueprintResults, categoryId: string): number {
  return results.categoryResults.find((c) => c.category === categoryId)?.score ?? 0;
}

// ── Match ─────────────────────────────────────────────────────

/** Compare two people. Deterministic: same input, same output. */
export function buildMatch(mode: RelationshipType, inviter: MatchSide, invitee: MatchSide): Match {
  const categories = CATEGORY_ORDER.filter((c) => mode !== "platonic" || c !== "children");
  const comparisons = new Map(categories.map((c) => [c, compareCategory(c, inviter.answers, invitee.answers)]));

  const scores = new Map<AssessmentCategory, number | null>();
  let compared = 0;
  let total = 0;
  for (const [category, comparison] of comparisons) {
    scores.set(category, comparison.score);
    compared += comparison.compared;
    total += comparison.total;
  }

  const topics = findTopics(mode, inviter.answers, invitee.answers, scores);
  const children = scores.get("children");
  if (children != null && topics.some((t) => t.categoryId === "children" && t.cap !== undefined)) {
    scores.set("children", Math.min(children, CHILDREN_CONFLICT_CATEGORY_CAP));
  }

  // A category without enough shared answers is left out, not counted as neutral.
  const categoryAlignments: CategoryAlignment[] = [];
  let weightedSum = 0;
  let totalWeight = 0;
  for (const [categoryId, comparison] of comparisons) {
    const score = scores.get(categoryId);
    if (score == null) continue;
    const weight =
      (DEFAULT_WEIGHTS[categoryId] ?? 1) * priorityWeight(categoryId, inviter.priorities ?? [], invitee.priorities ?? []);
    weightedSum += score * weight;
    totalWeight += weight;
    categoryAlignments.push({
      categoryId,
      categoryName: CATEGORY_LABELS[categoryId],
      // Kept for the shipped mobile app; not used in the score or shown on web.
      inviterScore: categoryScore(inviter.results, categoryId),
      inviteeScore: categoryScore(invitee.results, categoryId),
      alignment: Math.round(score),
      sharedStrengths: comparison.sharedStrengths,
      divergentAreas: comparison.divergentAreas,
    });
  }

  const exactCoverage = total > 0 ? (100 * compared) / total : 0;
  const base = { coverage: Math.floor(exactCoverage), version: MATCH_VERSION, createdAt: new Date().toISOString() };
  if (exactCoverage < MIN_COVERAGE || totalWeight === 0) {
    return { alignment: { ...base, overallAlignment: null, categoryAlignments: [] }, report: null };
  }

  const limits = topics.filter((t) => t.cap !== undefined);
  const cap = Math.min(100, ...limits.map((t) => t.cap ?? 100));
  const overallAlignment = Math.min(cap, Math.round(weightedSum / totalWeight));
  const potentialConflicts = buildConflicts(scores, topics);
  const dealBreakerIntersections: DealBreakerIntersection[] = limits.map((t) => ({
    categoryId: t.categoryId,
    categoryName: CATEGORY_LABELS[t.categoryId],
    // A conflict belongs to the pair; never say which person it comes from.
    inviterTriggered: true,
    inviteeTriggered: true,
    bothTriggered: true,
  }));

  return {
    alignment: { ...base, overallAlignment, categoryAlignments },
    report: {
      overallCompatibility: overallAlignment,
      categoryComparisons: categoryAlignments,
      sharedStrengths: categoryAlignments
        .filter((c) => c.alignment >= 75 && c.sharedStrengths.length > 0)
        .map((c) => ({ categoryId: c.categoryId, categoryName: c.categoryName, questionIds: c.sharedStrengths })),
      potentialConflicts,
      conversationGuides: generateConversationGuides(potentialConflicts),
      growthOpportunities: findGrowthOpportunities(mode, inviter, invitee),
      dealBreakerIntersections,
    },
  };
}

// ── Conversation guides ───────────────────────────────────────

type PromptBank = Record<string, string[]>;

const CONVERSATION_PROMPTS: PromptBank = {
  // Core Values
  "core_values|value_clash": [
    "What does a successful partnership look like to you?",
    "Which values from your upbringing do you want to carry forward, and which would you leave behind?",
    "When have your core values been tested in a relationship before?",
    "How do you know when a value is non-negotiable versus something you can compromise on?",
    "What value do you most want your partner to share with you?",
  ],
  // Communication
  "communication|communication_mismatch": [
    "When you disagree, what helps you feel heard?",
    "How do you prefer to receive difficult feedback?",
    "What does a healthy conflict resolution process look like to you?",
    "How did your family handle disagreements when you were growing up?",
    "What's one communication pattern you'd like to improve in your relationships?",
  ],
  // Lifestyle
  "lifestyle|lifestyle_gap": [
    "What does a typical ideal weekend look like for you?",
    "How important is routine versus spontaneity in your daily life?",
    "How do you balance time together versus time apart in a relationship?",
    "What role does physical activity or wellness play in your life?",
    "How do you recharge after a stressful day?",
  ],
  // Money
  "money|vision_difference": [
    "How was money discussed in your family growing up?",
    "What does financial security mean to you?",
    "How do you approach saving versus spending on experiences?",
    "What are your long-term financial goals, and how do you plan to reach them?",
    "How would you handle a major unexpected expense?",
  ],
  // Career
  "career|vision_difference": [
    "How do you define career success?",
    "How do you balance career ambition with personal life?",
    "Would you relocate for a career opportunity? Under what circumstances?",
    "How important is it that your partner supports your career goals?",
    "What role does work play in your sense of identity and purpose?",
  ],
  // Family
  "family|vision_difference": [
    "How do you define 'family'?",
    "How close do you want to be with extended family?",
    "What family traditions matter most to you?",
    "How do you handle family obligations versus your own needs?",
    "What boundaries with family feel healthy to you?",
  ],
  // Children
  "children|vision_difference": [
    "What does your ideal family picture look like in 10 years?",
    "How were you raised, and how does that shape your views on parenting?",
    "What are your thoughts on parenting styles and discipline?",
    "How would you balance parenting responsibilities with your partner?",
    "What concerns or hopes do you have about becoming a parent?",
  ],
  // Conflict Resolution
  "conflict_resolution|value_clash": [
    "When conflict arises, what's your first instinct — address it or take space?",
    "What helps you feel safe and respected during a disagreement?",
    "How do you rebuild connection after a difficult conversation?",
    "What's one thing a past partner did during conflict that worked well for you?",
    "How do you handle it when you and your partner can't reach agreement?",
  ],
  // Health & Wellness
  "health_wellness|lifestyle_gap": [
    "What role does physical health play in your daily life?",
    "How do you approach mental and emotional well-being?",
    "How do you handle stress, and what support do you need from a partner?",
    "What does a healthy lifestyle look like to you, practically speaking?",
    "How do you feel about sharing health goals or habits with a partner?",
  ],
  // Personal Growth
  "personal_growth|vision_difference": [
    "What personal goals are you currently working toward?",
    "How important is it that you and your partner grow together?",
    "How do you stay motivated when working on yourself?",
    "What's an area where you'd like your partner's support in growing?",
    "What does it mean to you for two people to 'grow together' in a relationship?",
  ],
  // Social Life
  "social_life|lifestyle_gap": [
    "How do you balance friendships and a romantic relationship?",
    "What does your ideal social life look like?",
    "How important is it that you and your partner share a friend group?",
    "How do you feel about solo social time versus socializing as a couple?",
    "What role does community or belonging play in your life?",
  ],
  // Long-Term Vision
  "long_term_vision|vision_difference": [
    "Where do you see yourself in 10 years?",
    "What does 'home' mean to you?",
    "How do you think about aging and long-term planning?",
    "What dreams or aspirations do you most want to pursue?",
    "What does a meaningful life look like to you?",
  ],
};

// ── Fallback prompts for any category+type combo not in the bank ──

const FALLBACK_PROMPTS: string[] = [
  "What matters most to you in this area of your life?",
  "How has your perspective on this topic evolved over time?",
  "What would your ideal partnership look like in this area?",
  "How can your partner best support you in this aspect of your relationship?",
];

/**
 * Generate conversation guides for each conflict.
 * Uses a rule-based prompt bank keyed by category + conflict type.
 */
export function generateConversationGuides(
  conflicts: ConflictItem[],
): ConversationGuide[] {
  const guides: ConversationGuide[] = [];

  for (const conflict of conflicts) {
    const key = `${conflict.categoryId}|${conflict.type}`;
    const prompts = CONVERSATION_PROMPTS[key] ?? FALLBACK_PROMPTS;

    guides.push({
      categoryId: conflict.categoryId,
      categoryName: conflict.categoryName,
      topic: `Discussing your differences in ${conflict.categoryName}`,
      prompts,
    });
  }

  return guides;
}
