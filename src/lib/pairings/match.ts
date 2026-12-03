// ──────────────────────────────────────────────────────────────
// SolidGround AI — Shared Alignment Match steps (web + mobile)
// ──────────────────────────────────────────────────────────────
// These functions take the SERVICE client because they read both people's
// answers. Callers must first check that the signed-in user may connect these
// two people. Answers never leave this module.
// ──────────────────────────────────────────────────────────────
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlueprintResults } from "@/lib/scoring/types";
import type { ComparisonReport, RelationshipType } from "@/types";
import { buildMatch, hasEnoughAnswers, type Answers, type Match } from "./alignment";

/** Shown when a match exists but cannot be scored. */
export const NOT_ENOUGH_ANSWERS =
  "Not enough answers to compare yet. Both people need to answer at least 70% of the same questions.";

export interface MatchPerson {
  userId: string;
  sessionId: string;
  results: BlueprintResults;
}

/**
 * Load a session's answers. Throws on any error so that a failed read is never
 * mistaken for unanswered questions. The owner check matters: a pending
 * pairing's session id is chosen by the inviter's client.
 */
async function loadAnswers(service: SupabaseClient, person: Pick<MatchPerson, "userId" | "sessionId">): Promise<Answers> {
  const { data: session, error: sessionError } = await service
    .from("assessment_sessions")
    .select("id")
    .eq("id", person.sessionId)
    .eq("user_id", person.userId)
    .maybeSingle();
  if (sessionError) throw new Error(`Session read failed: ${sessionError.message}`);
  if (!session) throw new Error("Session does not belong to the expected user.");

  const { data, error } = await service
    .from("assessment_answers")
    .select("question_id, answer")
    .eq("session_id", person.sessionId);
  if (error) throw new Error(`Answers read failed: ${error.message}`);
  return new Map((data ?? []).map((row) => [row.question_id as string, row.answer as unknown]));
}

/**
 * Choose which of a person's completed assessments to match: the newest with
 * enough answers, otherwise the newest. `preferred` is tried first; when it is
 * not one of their completed sessions it is returned as is, and computeMatch
 * rejects it unless they own it. Throws if sessions or answers cannot be read.
 */
export async function findMatchSession(
  service: SupabaseClient,
  mode: RelationshipType,
  userId: string,
  preferred?: string,
): Promise<string | null> {
  const { data, error } = await service
    .from("assessment_sessions")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "completed")
    .order("completed_at", { ascending: false });
  if (error) throw new Error(`Sessions read failed: ${error.message}`);

  const ids = (data ?? []).map((row) => row.id as string);
  if (preferred && !ids.includes(preferred)) return preferred;
  const candidates = preferred ? [preferred, ...ids.filter((id) => id !== preferred)] : ids;
  for (const sessionId of candidates) {
    if (hasEnoughAnswers(mode, await loadAnswers(service, { userId, sessionId }))) return sessionId;
  }
  return candidates[0] ?? null;
}

/**
 * Categories a person marked very important (migration 042). Throws on error,
 * like loadAnswers, so a failed read never silently changes a score.
 */
async function loadPriorities(service: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await service.from("match_priorities").select("categories").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Priorities read failed: ${error.message}`);
  return (data?.categories as string[] | null) ?? [];
}

/** Compare two people. Throws if their answers or priorities cannot be read. */
export async function computeMatch(
  service: SupabaseClient,
  mode: RelationshipType,
  inviter: MatchPerson,
  invitee: MatchPerson,
): Promise<Match> {
  const [inviterAnswers, inviteeAnswers, inviterPriorities, inviteePriorities] = await Promise.all([
    loadAnswers(service, inviter),
    loadAnswers(service, invitee),
    loadPriorities(service, inviter.userId),
    loadPriorities(service, invitee.userId),
  ]);
  return buildMatch(
    mode,
    { results: inviter.results, answers: inviterAnswers, priorities: inviterPriorities },
    { results: invitee.results, answers: inviteeAnswers, priorities: inviteePriorities },
  );
}

/**
 * Save a match's report. Returns null when there is none to save or the write
 * fails; an accepted pairing must survive either.
 */
export async function saveMatchReport(
  service: SupabaseClient,
  pairingId: string,
  match: Match,
): Promise<ComparisonReport | null> {
  if (!match.report) return null;
  const report: ComparisonReport = { pairingId, ...match.report };
  const { error } = await service.from("comparison_reports").upsert(
    {
      pairing_id: pairingId,
      overall_compatibility: report.overallCompatibility,
      category_comparisons: report.categoryComparisons,
      shared_strengths: report.sharedStrengths,
      potential_conflicts: report.potentialConflicts,
      conversation_guides: report.conversationGuides,
      growth_opportunities: report.growthOpportunities,
      deal_breaker_intersections: report.dealBreakerIntersections,
    },
    { onConflict: "pairing_id" },
  );
  if (error) {
    console.error("Comparison report save error:", error.message);
    return null;
  }
  return report;
}
