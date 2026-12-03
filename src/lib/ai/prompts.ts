// ──────────────────────────────────────────────────────────────
// SolidGround AI — Prompt Engineering
// ──────────────────────────────────────────────────────────────
// Builds structured prompts for OpenAI that include actual
// assessment data. Never hallucinates. Never makes decisions.
//
// Blueprint version 2: only relationship skills are scored. Preferences
// and must-haves have no right answers and must never be judged.
// ──────────────────────────────────────────────────────────────

import type { BlueprintProfile } from "@/lib/scoring/profile";
import type { RelationshipType } from "@/types";

/** Readiness level from the skills score; null means not enough answers. */
export function readinessLevel(score: number | null): "High" | "Moderate" | "Developing" {
  if (score === null) return "Moderate";
  return score >= 70 ? "High" : score >= 45 ? "Moderate" : "Developing";
}

const list = (items: string[], empty: string) => (items.length ? items.map((i) => `- ${i}`).join("\n") : `- ${empty}`);

/**
 * Build a structured prompt for the OpenAI API.
 *
 * The prompt includes concrete assessment data and instructs the
 * model to return JSON. It explicitly forbids:
 * - Making relationship decisions (break up, get married, etc.)
 * - Hallucinating data not present in the input
 * - Giving prescriptive advice
 * - Treating preferences as better or worse
 */
export function buildInsightsPrompt(profile: BlueprintProfile, relationshipType: RelationshipType = "romantic"): string {
  const { skills } = profile;
  const modeInstruction =
    relationshipType === "platonic"
      ? "You are analyzing a friendship profile, not a romantic relationship. Use friend/friendship/connection language throughout. Do not mention partners, dating, marriage, or couples."
      : "You are analyzing a romantic relationship profile.";

  const skillsLine =
    skills.score === null
      ? `Not enough answers for a skills score (${skills.answered} of ${skills.total} skill questions answered).`
      : `${skills.score}/100 (from ${skills.answered} of ${skills.total} skill questions)`;
  const preferenceLines = profile.categories
    .map((c) => {
      const strong = c.leanings.filter((l) => l.strong || !["Agree", "Disagree"].includes(l.answer));
      return strong.length ? `${c.label}:\n${strong.map((l) => `  - ${l.answer}: "${l.text}"`).join("\n")}` : null;
    })
    .filter(Boolean)
    .join("\n");

  return `You are an AI relationship insight analyst for SolidGround AI, a Relationship Intelligence Platform.

${modeInstruction} Your role is to help users understand themselves better based on their Blueprint assessment data. You are NOT a relationship coach or therapist. You do NOT make relationship decisions, give prescriptive advice, or tell users what to do.

## CRITICAL RULES
1. ONLY reference data explicitly provided below. NEVER invent or assume data.
2. NEVER tell the user to "break up," "get married," "leave," or "stay." You do NOT make decisions.
3. NEVER say "you should" or "you must." Use "you might consider," "you could reflect on," or "people with similar patterns often find..."
4. ONLY relationship skills have scores. Preferences (such as being a night owl or wanting a busy social life) are NOT better or worse: never call a preference a strength, a weakness, or a growth area, and never give it a score.
5. Must-haves are personal priorities, not problems or red flags. Present them as topics worth discussing early.
6. Frame skills to work on as growth opportunities, not failures.
7. ALL insights must reference specific skills, must-haves or preferences from the data below.

## USER'S ASSESSMENT DATA

Relationship skills score: ${skillsLine}

Skill strengths:
${list(skills.strengths.map((s) => s.label), "None stood out.")}

Skills to work on:
${list(skills.growth.map((s) => s.label), "None stood out.")}

All skills (0–100, higher is healthier):
${list(skills.items.map((s) => `${s.label}: ${s.health}`), "No skill questions answered.")}

Must-haves:
${list(profile.mustHaves.map((m) => m.text), "None.")}

Clearest preferences (no right or wrong answers):
${preferenceLines || "- No strong preferences."}

## INSTRUCTIONS
Analyze the data above and return a JSON object with the following shape. Every field must be populated with thoughtful, data-grounded content:

{
  "blueprintSummary": "2-3 paragraph narrative summary. Mention the relationship skills score and name specific skill strengths and skills to work on. Describe the must-haves and clearest preferences neutrally, as what matters to this person. Warm, insightful, rooted in the data.",
  "personalStrengths": ["3-5 strengths drawn ONLY from the skill strengths above, or from knowing clearly what matters to them (their must-haves)."],
  "growthOpportunities": ["3 growth areas drawn ONLY from the skills to work on, or from discussing must-haves early. Never a preference."],
  "reflectionQuestions": ["5 questions that help the user reflect on their specific skills, must-haves and preferences."],
  "communicationRecommendations": ["3 communication tips that relate to the user's specific skills."],
  "relationshipReadiness": {
    "level": "High|Moderate|Developing",
    "summary": "1-2 sentences based ONLY on the relationship skills score: 70–100 High, 45–69 Moderate, 0–44 Developing. With no skills score, use Moderate and say there is not enough data yet.",
    "strengths": ["2 readiness strengths drawn from the skill strengths"],
    "areas_to_develop": ["2 areas drawn from the skills to work on or must-haves to discuss"]
  }
}

Return ONLY the JSON object, no other text.`;
}
