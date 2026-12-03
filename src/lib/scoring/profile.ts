// ──────────────────────────────────────────────────────────────
// SolidGround AI — Individual Blueprint (version 2)
// ──────────────────────────────────────────────────────────────
// What one person's answers say, without ranking preferences as better or
// worse. Only relationship skills are scored. Preferences become a profile,
// and answers about children, values and family become must-haves to talk
// about. Pure: no database calls.
//
// The stored blueprint_results (version 1 scores) are still written for the
// shipped mobile app; the web uses this instead.
// ──────────────────────────────────────────────────────────────

import type { AssessmentCategory, AssessmentQuestion, RelationshipType } from "@/types";
import { CATEGORY_LABELS, CATEGORY_ORDER, getQuestionById, getQuestionsByCategory } from "@/lib/assessment/questions";
import { getScoringConfig } from "./scoring-config";
import { scoreQuestion } from "./engine";
import { SKILL_QUESTIONS } from "@/lib/pairings/matching-config";

export const BLUEPRINT_VERSION = 2;

/** Fewer answered skill questions than this gives no skills score. */
export const MIN_SKILL_ANSWERS = 6;

/** A skill at or above this is a strength; at or below STRUGGLE_AT, one to work on. */
export const STRENGTH_AT = 75;
export const STRUGGLE_AT = 25;

/** Short, positively worded names for the skill questions. */
export const SKILL_LABELS: Readonly<Record<string, string>> = {
  communication_02: "Saying what you need instead of expecting it to be guessed",
  communication_05: "Staying engaged during heated arguments",
  communication_06: "Starting difficult conversations",
  conflict_resolution_02: "Staying calm when criticised",
  conflict_resolution_03: "Choosing your words in arguments",
  conflict_resolution_04: "Compromising to resolve a conflict",
  conflict_resolution_05: "Putting the relationship ahead of winning",
  conflict_resolution_06: "Letting go after arguments",
  conflict_resolution_07: "Getting outside help before giving up",
  career_08: "Leaving work stress at work",
  health_wellness_07: "Talking openly about mental health",
  personal_growth_03: "Seeking honest feedback",
};

export interface SkillItem {
  questionId: string;
  label: string;
  /** How healthy the answer is, 0–100. */
  health: number;
}

export interface Leaning {
  questionId: string;
  /** The statement or question, in the assessment's mode. */
  text: string;
  /** The person's answer, e.g. "Agree" or an option label. */
  answer: string;
  strong: boolean;
}

export interface ProfileCategory {
  category: AssessmentCategory;
  label: string;
  answered: number;
  total: number;
  /** Clear answers only; neutral answers are left out. */
  leanings: Leaning[];
}

export interface MustHave {
  id: "children" | "parenting" | "shared_values" | "shared_faith" | "family_first";
  text: string;
}

export interface BlueprintProfile {
  version: typeof BLUEPRINT_VERSION;
  sessionId: string;
  mode: RelationshipType;
  completedAt?: string;
  /** Share of this assessment's questions answered, 0–100. */
  coverage: number;
  skills: {
    /** Average skill health, or null with too few answers. */
    score: number | null;
    answered: number;
    total: number;
    items: SkillItem[];
    strengths: SkillItem[];
    growth: SkillItem[];
  };
  categories: ProfileCategory[];
  mustHaves: MustHave[];
}

const LIKERT_ANSWERS = ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"];

/** A usable answer, or undefined when missing or not valid for the question. */
export function validAnswer(question: AssessmentQuestion, answer: unknown): number | string | undefined {
  if (question.type === "likert_5") {
    return typeof answer === "number" && Number.isInteger(answer) && answer >= 1 && answer <= 5 ? answer : undefined;
  }
  return typeof answer === "string" && question.options?.some((o) => o.value === answer) ? answer : undefined;
}

/** How healthy a skill answer (1–5) is, 0–100. */
export function skillHealth(questionId: string, answer: number): number {
  const config = getScoringConfig(questionId);
  return config ? scoreQuestion(config, answer) : 50;
}

/** The categories in an assessment: friendships have no children questions. */
export function profileCategories(mode: RelationshipType): AssessmentCategory[] {
  return CATEGORY_ORDER.filter((c) => mode !== "platonic" || c !== "children");
}

function questionText(question: AssessmentQuestion, mode: RelationshipType): string {
  return mode === "platonic" ? (question.platonicText ?? question.text) : question.text;
}

function likertById(answers: ReadonlyMap<string, unknown>, questionId: string): number | undefined {
  const question = getQuestionById(questionId);
  const answer = question && validAnswer(question, answers.get(questionId));
  return typeof answer === "number" ? answer : undefined;
}

function findMustHaves(mode: RelationshipType, answers: ReadonlyMap<string, unknown>): MustHave[] {
  const mustHaves: MustHave[] = [];
  const agrees = (id: string) => (likertById(answers, id) ?? 0) >= 4;

  if (mode === "romantic") {
    const howMany = getQuestionById("children_05");
    const wish = howMany && validAnswer(howMany, answers.get("children_05"));
    if (typeof wish === "string") {
      const label = howMany?.options?.find((o) => o.value === wish)?.label.toLowerCase() ?? wish;
      const needsPartnerWhoWants = wish !== "none" && wish !== "undecided" && (likertById(answers, "children_04") ?? 5) <= 2;
      mustHaves.push({
        id: "children",
        text:
          wish === "none"
            ? "You don't want children."
            : wish === "undecided"
              ? "You're undecided about having children."
              : `You'd like children (ideally ${label})${needsPartnerWhoWants ? ", and a partner who wants them too" : ""}.`,
      });
    }
    if (agrees("children_06")) {
      mustHaves.push({ id: "parenting", text: "You'd want a partner who shares your approach to parenting." });
    }
  }
  if (agrees("core_values_02")) mustHaves.push({ id: "shared_values", text: "Shared core values are essential to you." });
  if (agrees("core_values_03")) mustHaves.push({ id: "shared_faith", text: "Shared faith or spirituality is essential to you." });
  if (mode === "romantic" && agrees("family_04")) {
    mustHaves.push({ id: "family_first", text: "Your family of origin comes first for you." });
  }
  return mustHaves;
}

/** Build one person's Blueprint from their answers. Deterministic. */
export function buildBlueprintProfile(input: {
  sessionId: string;
  mode: RelationshipType;
  answers: ReadonlyMap<string, unknown>;
  completedAt?: string;
}): BlueprintProfile {
  const { mode, answers } = input;
  const categories: ProfileCategory[] = [];
  const skillItems: SkillItem[] = [];
  let answered = 0;
  let total = 0;

  for (const category of profileCategories(mode)) {
    const questions = getQuestionsByCategory(category);
    const leanings: Leaning[] = [];
    let categoryAnswered = 0;

    for (const question of questions) {
      const answer = validAnswer(question, answers.get(question.id));
      if (answer === undefined) continue;
      categoryAnswered++;

      if (SKILL_QUESTIONS.has(question.id) && typeof answer === "number") {
        skillItems.push({ questionId: question.id, label: SKILL_LABELS[question.id] ?? question.text, health: skillHealth(question.id, answer) });
      } else if (typeof answer === "number") {
        if (answer !== 3) {
          leanings.push({ questionId: question.id, text: questionText(question, mode), answer: LIKERT_ANSWERS[answer - 1], strong: answer === 1 || answer === 5 });
        }
      } else {
        const label = question.options?.find((o) => o.value === answer)?.label ?? answer;
        leanings.push({ questionId: question.id, text: questionText(question, mode), answer: label, strong: false });
      }
    }

    answered += categoryAnswered;
    total += questions.length;
    categories.push({ category, label: CATEGORY_LABELS[category], answered: categoryAnswered, total: questions.length, leanings });
  }

  const skillTotal = [...SKILL_QUESTIONS].filter((id) => {
    const q = getQuestionById(id);
    return q && profileCategories(mode).includes(q.category);
  }).length;
  const score =
    skillItems.length >= MIN_SKILL_ANSWERS
      ? Math.round(skillItems.reduce((sum, s) => sum + s.health, 0) / skillItems.length)
      : null;

  return {
    version: BLUEPRINT_VERSION,
    sessionId: input.sessionId,
    mode,
    completedAt: input.completedAt,
    coverage: total > 0 ? Math.floor((100 * answered) / total) : 0,
    skills: {
      score,
      answered: skillItems.length,
      total: skillTotal,
      items: skillItems,
      strengths: skillItems.filter((s) => s.health >= STRENGTH_AT).sort((a, b) => b.health - a.health),
      growth: skillItems.filter((s) => s.health <= STRUGGLE_AT).sort((a, b) => a.health - b.health),
    },
    categories,
    mustHaves: findMustHaves(mode, answers),
  };
}
