import type { SupabaseClient } from "@supabase/supabase-js";
import type { RelationshipType } from "@/types";
import { buildBlueprintProfile, type BlueprintProfile } from "./profile";

/**
 * One person's version 2 Blueprint for a completed session they own, or null.
 * Use the signed-in user's client so RLS applies; userId must come from
 * auth.getUser() (or authenticateRequest), never from the request.
 */
export async function loadBlueprintProfile(
  supabase: SupabaseClient,
  sessionId: string,
  userId: string,
): Promise<BlueprintProfile | null> {
  const { data: session, error: sessionError } = await supabase
    .from("assessment_sessions")
    .select("id, mode, status, completed_at, updated_at")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (sessionError) {
    console.warn("[blueprint] session read failed:", sessionError.message);
    return null;
  }
  if (!session || session.status !== "completed") return null;

  const { data: rows, error } = await supabase
    .from("assessment_answers")
    .select("question_id, answer")
    .eq("session_id", sessionId);
  if (error) {
    console.warn("[blueprint] answers read failed:", error.message);
    return null;
  }

  return buildBlueprintProfile({
    sessionId,
    mode: (session.mode as RelationshipType | null) === "platonic" ? "platonic" : "romantic",
    answers: new Map((rows ?? []).map((r) => [r.question_id as string, r.answer as unknown])),
    completedAt: (session.completed_at ?? session.updated_at ?? undefined) as string | undefined,
  });
}
