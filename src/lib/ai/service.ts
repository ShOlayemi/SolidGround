// ──────────────────────────────────────────────────────────────
// SolidGround AI — AI Service
// ──────────────────────────────────────────────────────────────
// Orchestrates AI insight generation through the provider
// abstraction (OpenAI or Mock), plus response validation, caching,
// and fallback handling.
// ──────────────────────────────────────────────────────────────

import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlueprintProfile } from "@/lib/scoring/profile";
import { loadBlueprintProfile } from "@/lib/scoring/load-profile";
import { readinessLevel } from "./prompts";
import type { AIInsights, RelationshipType } from "@/types";
import { createClient } from "@/lib/supabase/server";
import { aiProvider } from "./providerFactory";

// ── OpenAI client (lazy init) ──────────────────────────────────
// Used by OpenAIProvider. Kept here so the provider abstraction
// can reuse the same client and env validation.

export function getOpenAI(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not set in environment.");
  }
  return new OpenAI({ apiKey });
}

// ── Fallback insights (returned on error) ──────────────────────
// Used by OpenAIProvider when the API call fails.

/** Stored in relationship_readiness so insights written from version 1 scores are regenerated. */
export const INSIGHTS_VERSION = 2;

export function fallbackInsights(sessionId: string, profile: BlueprintProfile, relationshipType: RelationshipType = "romantic"): AIInsights {
  const friend = relationshipType === "platonic";
  const noun = friend ? "friendship" : "relationship";
  const person = friend ? "friend" : "partner";
  const { score, strengths, growth } = profile.skills;
  const top = strengths[0]?.label;
  const low = growth[0]?.label;
  const level = readinessLevel(score);

  return {
    sessionId,
    blueprintSummary: `${score === null ? "There aren't enough answers yet for a relationship skills score." : `Your relationship skills score is ${score}/100.`}${top ? ` A clear strength is ${top.toLowerCase()}.` : ""}${low ? ` A skill worth working on is ${low.toLowerCase()}.` : ""}

Your preferences aren't scored, because there are no right answers to them. ${profile.mustHaves.length ? `You named ${profile.mustHaves.length} must-have${profile.mustHaves.length === 1 ? "" : "s"}, which are worth talking about early with a ${person}.` : "These insights are a starting point for self-reflection, not a judgment."}

AI-powered insights are temporarily unavailable. The summary above is based on your answers. Please try generating AI insights again later.`,
    personalStrengths: [
      ...strengths.slice(0, 3).map((s) => s.label),
      "Self-awareness demonstrated through completing the full assessment",
      `Willingness to engage in structured ${noun} reflection`,
    ],
    growthOpportunities: [
      ...growth.slice(0, 2).map((s) => s.label),
      `${person[0].toUpperCase() + person.slice(1)} comparison (Alignment Match™) can show where your preferences differ`,
    ],
    reflectionQuestions: [
      top ? `When has ${top.toLowerCase()} helped you in a past ${noun}?` : `Which of your ${noun} habits are you proudest of?`,
      low ? `What makes ${low.toLowerCase()} hard for you?` : "Which skill would you most like to strengthen this year?",
      `Which of your must-haves would you raise first with a ${person}?`,
      "What's one pattern you noticed across all your responses?",
      "If you retook this in a year, which answers would you most want to change?",
    ],
    communicationRecommendations: [
      `Use 'I feel' statements when discussing sensitive topics with a ${person}`,
      `Practice active listening by summarizing what a ${person} said before responding`,
      "Schedule regular check-ins rather than waiting for issues to surface",
    ],
    relationshipReadiness: {
      level,
      summary: score === null
        ? "There isn't enough data yet for a readiness summary."
        : `Based on a relationship skills score of ${score}/100, you show ${level.toLowerCase()} readiness for a ${friend ? "strong friendship foundation" : "serious relationship"}.`,
      strengths: [top ?? "Completion of structured self-assessment", "Knowing what matters to you"],
      areas_to_develop: [low ?? "Continued self-reflection and growth", "Discussing your must-haves early"],
      version: INSIGHTS_VERSION,
    },
  };
}

// ── Response shape validation ──────────────────────────────────
// Used by OpenAIProvider to validate and normalize the raw
// JSON returned by the model.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function validateAIResponse(data: any): AIInsights {
  // Required top-level fields
  const requiredStrings = [
    "blueprintSummary",
  ] as const;
  const requiredArrays = [
    "personalStrengths",
    "growthOpportunities",
    "reflectionQuestions",
    "communicationRecommendations",
  ] as const;

  for (const field of requiredStrings) {
    if (typeof data[field] !== "string") {
      throw new Error(`AI response missing or invalid field: ${field}`);
    }
  }
  for (const field of requiredArrays) {
    if (!Array.isArray(data[field])) {
      throw new Error(`AI response missing or invalid field: ${field}`);
    }
  }

  // Validate relationshipReadiness
  const rr = data.relationshipReadiness;
  if (!rr || typeof rr !== "object") {
    throw new Error("AI response missing relationshipReadiness");
  }
  if (typeof rr.level !== "string" || !["High", "Moderate", "Developing"].includes(rr.level)) {
    rr.level = "Moderate"; // safe fallback
  }
  if (typeof rr.summary !== "string") {
    rr.summary = "Readiness assessment based on your Compatibility Blueprint results.";
  }
  if (!Array.isArray(rr.strengths)) {
    rr.strengths = [];
  }
  if (!Array.isArray(rr.areas_to_develop)) {
    rr.areas_to_develop = [];
  }

  return {
    sessionId: "",
    blueprintSummary: data.blueprintSummary as string,
    personalStrengths: data.personalStrengths as string[],
    growthOpportunities: data.growthOpportunities as string[],
    reflectionQuestions: data.reflectionQuestions as string[],
    communicationRecommendations: data.communicationRecommendations as string[],
    relationshipReadiness: {
      level: rr.level as string,
      summary: rr.summary as string,
      strengths: rr.strengths as string[],
      areas_to_develop: rr.areas_to_develop as string[],
      version: INSIGHTS_VERSION,
    },
  };
}

// ── Generate Insights ──────────────────────────────────────────

/**
 * Generate AI-powered insights from a version 2 Blueprint using the
 * active provider (OpenAI by default, Mock in mock mode).
 *
 * NEVER throws — providers return a fallback on any error.
 */
export async function generateInsights(
  profile: BlueprintProfile, relationshipType: RelationshipType = "romantic",
): Promise<AIInsights> {
  const insights = await aiProvider.generateInsights(profile, relationshipType);
  insights.relationshipReadiness = { ...insights.relationshipReadiness, version: INSIGHTS_VERSION };
  return insights;
}

// ── Get or Generate with Caching ───────────────────────────────

/**
 * Check the ai_insights table for cached insights.
 * If found, return immediately (no API call).
 * If not found, generate new insights, store, and return.
 *
 * This is the caching layer that prevents duplicate API costs.
 *
 * Backward-compatible, ADD-only signature:
 *   getOrGenerateInsights(sessionId)
 *     → cookie-authenticated createClient() + its session (unchanged web path)
 *   getOrGenerateInsights(sessionId, client, userId)
 *     → the caller's token-bound client + an already-verified userId (the
 *       mobile bearer-token route), so RLS still applies to every query.
 */
export async function getOrGenerateInsights(
  sessionId: string,
  client?: SupabaseClient,
  knownUserId?: string,
): Promise<{ success: boolean; insights?: AIInsights; error?: string; cached?: boolean }> {
  try {
    // Backward-compatible: with no extra args this uses the cookie-authenticated
    // createClient() and its session (the web app's historical path). The mobile
    // bearer-token route passes a token-bound client + the already-verified userId
    // (from authenticateRequest), so RLS applies exactly as for the web app.
    const supabase = client ?? (await createClient());

    // Auth check — userId derives from the authenticated session unless the
    // caller has already verified it (e.g. the bearer-token API route).
    let userId = knownUserId;
    if (!userId) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        return { success: false, error: "Not authenticated." };
      }
      userId = user.id;
    }

    // ── CACHE CHECK ──────────────────────────────────────────
    const { data: cachedRow, error: cacheError } = await supabase
      .from("ai_insights")
      .select("id, session_id, blueprint_summary, personal_strengths, growth_opportunities, reflection_questions, communication_recommendations, relationship_readiness, generated_at")
      .eq("session_id", sessionId)
      .eq("user_id", userId)
      .maybeSingle();

    if (cacheError) {
      console.warn("AI insights cache query error:", cacheError.message);
    }

    // Regenerate cached fallbacks and insights written from version 1 scores.
    const isCachedFallback = cachedRow?.blueprint_summary?.includes("temporarily unavailable");
    const isOldVersion =
      (cachedRow?.relationship_readiness as { version?: number } | null | undefined)?.version !== INSIGHTS_VERSION;

    if (cachedRow && !isCachedFallback && !isOldVersion) {
      return {
        success: true,
        cached: true,
        insights: {
          id: cachedRow.id,
          sessionId: cachedRow.session_id,
          blueprintSummary: cachedRow.blueprint_summary,
          personalStrengths: cachedRow.personal_strengths as string[],
          growthOpportunities: cachedRow.growth_opportunities as string[],
          reflectionQuestions: cachedRow.reflection_questions as string[],
          communicationRecommendations: cachedRow.communication_recommendations as string[],
          relationshipReadiness: cachedRow.relationship_readiness as AIInsights["relationshipReadiness"],
          generatedAt: cachedRow.generated_at,
        },
      };
    }

    // ── BUILD THE BLUEPRINT ──────────────────────────────────
    const profile = await loadBlueprintProfile(supabase, sessionId, userId);
    if (!profile) {
      return { success: false, error: "Blueprint results not found for this session." };
    }

    // ── GENERATE ─────────────────────────────────────────────
    const insights = await generateInsights(profile, profile.mode);
    insights.sessionId = sessionId;

    // ── STORE ────────────────────────────────────────────────
    // Upsert: replaces a cached fallback or old-version row (migration 042).
    const { error: insertError } = await supabase.from("ai_insights").upsert({
      user_id: userId,
      session_id: sessionId,
      blueprint_summary: insights.blueprintSummary,
      personal_strengths: insights.personalStrengths,
      growth_opportunities: insights.growthOpportunities,
      reflection_questions: insights.reflectionQuestions,
      communication_recommendations: insights.communicationRecommendations,
      relationship_readiness: insights.relationshipReadiness,
      generated_at: new Date().toISOString(),
    }, { onConflict: "session_id" });

    if (insertError) {
      console.error("Failed to store AI insights:", insertError);
      // Non-fatal: return insights even if storage fails
    }

    return { success: true, cached: false, insights };
  } catch (err) {
    console.error("getOrGenerateInsights error:", err);
    return { success: false, error: "Failed to generate AI insights." };
  }
}
