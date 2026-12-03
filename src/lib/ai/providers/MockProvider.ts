// ──────────────────────────────────────────────────────────────
// SolidGround AI — Mock AI Provider
// ──────────────────────────────────────────────────────────────
// Deterministic, offline AI insights generator for development,
// demos, and testing. Produces realistic, data-grounded insights
// from a version 2 Blueprint using business rules. It never calls
// an external API and never makes network requests.
//
// Only relationship skills are judged. Preferences and must-haves are
// described neutrally, as the prompt requires of the real model.
// ──────────────────────────────────────────────────────────────

import type { BlueprintProfile } from "@/lib/scoring/profile";
import type { AIInsights, RelationshipType } from "@/types";
import type { AIProvider } from "./types";
import { readinessLevel } from "../prompts";

const COMMUNICATION_SKILLS = ["communication_02", "communication_05", "communication_06"];

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export class MockProvider implements AIProvider {
  async generateInsights(profile: BlueprintProfile, relationshipType: RelationshipType = "romantic"): Promise<AIInsights> {
    return this.buildInsights(profile, relationshipType);
  }

  private buildInsights(profile: BlueprintProfile, relationshipType: RelationshipType): AIInsights {
    const { sessionId, skills, mustHaves } = profile;
    const friend = relationshipType === "platonic";
    const person = friend ? "friend" : "partner";
    const noun = friend ? "friendship" : "relationship";
    const blueprint = friend ? "Friendship Blueprint" : "Compatibility Blueprint™";
    const level = readinessLevel(skills.score);
    const strengths = skills.strengths.map((s) => s.label);
    const growth = skills.growth.map((s) => s.label);
    const clearest = profile.categories
      .map((c) => ({ label: c.label, strong: c.leanings.filter((l) => l.strong).length }))
      .sort((a, b) => b.strong - a.strong || a.label.localeCompare(b.label))[0];

    // ── blueprintSummary: 3 paragraphs ───────────────────────
    const paragraph1 =
      skills.score === null
        ? `Your ${blueprint} doesn't have enough answers yet for a relationship skills score. The skills questions cover how you communicate and handle conflict; answering more of them will give you a clearer picture.`
        : level === "High"
          ? `Your relationship skills score is ${skills.score}/100, a strong result. Your answers suggest healthy habits for the hard moments every ${noun} has, from disagreements to difficult conversations.`
          : level === "Moderate"
            ? `Your relationship skills score is ${skills.score}/100: a solid foundation with some habits worth practising. That's a common and workable place to be.`
            : `Your relationship skills score is ${skills.score}/100. Several of the habits that help a ${noun} through hard moments are worth working on, and the specific skills below are a good place to start.`;

    const paragraph2 =
      strengths.length || growth.length
        ? `${strengths.length ? `Clear strengths: ${strengths.slice(0, 3).map(lower).join("; ")}.` : ""}${strengths.length && growth.length ? " " : ""}${growth.length ? `Worth working on: ${growth.slice(0, 3).map(lower).join("; ")}.` : ""}`
        : `None of your skills stand out as especially strong or as needing work; your answers sit in the healthy middle.`;

    const paragraph3 = mustHaves.length
      ? `You named ${mustHaves.length} must-have${mustHaves.length === 1 ? "" : "s"}, such as: ${lower(mustHaves[0].text)} These aren't good or bad; they're worth raising early with a ${person}. Your other preferences aren't scored, because there are no right answers to them.`
      : `You didn't name any must-haves. Your preferences aren't scored, because there are no right answers to them; a match compares them with a ${person}'s answers.`;

    const blueprintSummary = `${paragraph1}\n\n${paragraph2}\n\n${paragraph3}`;

    // ── personalStrengths: 3–5 ───────────────────────────────
    const personalStrengths = strengths.slice(0, 5).map((s) => `${s}: a habit that helps a ${noun} through hard moments`);
    if (mustHaves.length && personalStrengths.length < 5) {
      personalStrengths.push(`Knowing clearly what matters to you (${mustHaves.length} must-have${mustHaves.length === 1 ? "" : "s"})`);
    }
    for (const filler of [`Honest self-assessment across ${profile.categories.length} topics`, `Commitment to understanding yourself in a ${noun}`]) {
      if (personalStrengths.length < 3) personalStrengths.push(filler);
    }

    // ── growthOpportunities: 3 ───────────────────────────────
    const growthOpportunities = growth.slice(0, 3).map((s) => `${s}: practising this could make disagreements easier`);
    if (mustHaves.length && growthOpportunities.length < 3) {
      growthOpportunities.push(`Raising your must-haves early and openly with a ${person}`);
    }
    for (const filler of [
      `Comparing your preferences with a ${person}'s through an Alignment Match™`,
      "Noticing which of your answers might change in different situations",
    ]) {
      if (growthOpportunities.length < 3) growthOpportunities.push(filler);
    }

    // ── reflectionQuestions: 5 ───────────────────────────────
    const reflectionQuestions = [
      strengths[0] ? `When has ${lower(strengths[0])} helped you in a past ${noun}?` : `Which of your ${noun} habits are you proudest of?`,
      growth[0] ? `What makes ${lower(growth[0])} hard for you, and what would make it easier?` : "Which skill would you most like to strengthen over the next year?",
      mustHaves[0] ? `How would you bring up this must-have with a ${person}: ${lower(mustHaves[0].text)}` : "Is there anything you'd consider a must-have that the assessment didn't ask about?",
      clearest && clearest.strong > 0 ? `Your clearest preferences are in ${clearest.label}. Where do they come from?` : "Which of your preferences do you hold most firmly, and why?",
      `If a ${person} read your Blueprint, what would you most want to talk about first?`,
    ];

    // ── communicationRecommendations: 3–4 ────────────────────
    const commItems = skills.items.filter((s) => COMMUNICATION_SKILLS.includes(s.questionId));
    const commScore = commItems.length ? commItems.reduce((sum, s) => sum + s.health, 0) / commItems.length : 50;
    const communicationRecommendations =
      commScore < 45
        ? [
            `Practice active listening: summarize what a ${person} said before sharing your own view.`,
            "Use \"I feel\" statements when a topic gets tense, so the discussion stays about your experience rather than blame.",
            "When you need a break in a heated moment, say so and agree when you'll come back to it.",
            "Say what you need directly; people can't reliably guess it.",
          ]
        : commScore < 70
          ? [
              "You have solid communication habits; the next step is making them explicit, such as naming when you need a pause.",
              `Ask open-ended questions about a ${person}'s perspective rather than confirming your own.`,
              "Create a shared repair ritual: a small gesture you both recognize as a reset after disagreement.",
            ]
          : [
              "Your communication skills are a real asset; use them deliberately when introducing harder topics.",
              "Keep refining by asking follow-up questions that go one layer deeper than the first answer.",
              `Make sure strong communication doesn't become one-sided; leave space for a ${person} to set the pace.`,
            ];

    // ── relationshipReadiness ────────────────────────────────
    const target = friend ? "a strong friendship foundation" : "a serious relationship";
    const readinessSummary =
      skills.score === null
        ? `There isn't enough data yet for a readiness summary; answering more of the skills questions will help.`
        : `Based on a relationship skills score of ${skills.score}/100, you show ${level.toLowerCase()} readiness for ${target}${strengths[0] ? `, with ${lower(strengths[0])} as a clear strength` : ""}.`;

    return {
      sessionId,
      blueprintSummary,
      personalStrengths,
      growthOpportunities,
      reflectionQuestions,
      communicationRecommendations,
      relationshipReadiness: {
        level,
        summary: readinessSummary,
        strengths: [strengths[0] ?? "Completing a structured self-assessment", strengths[1] ?? "Knowing what matters to you"],
        areas_to_develop: [
          growth[0] ?? "Keeping your healthy habits under stress",
          mustHaves.length ? `Discussing your must-haves early with a ${person}` : `Comparing preferences with a ${person}`,
        ],
      },
    };
  }
}
