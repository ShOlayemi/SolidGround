// ──────────────────────────────────────────────────────────────
// SolidGround AI — Connection requests (web + mobile)
// ──────────────────────────────────────────────────────────────
// The one implementation behind the web actions in ./actions.ts and
// POST /api/discover/requests[/respond]. Callers authenticate; userId must
// come from auth.getUser() or authenticateRequest. Uses the service client,
// so blocking and participation are checked here.
// ──────────────────────────────────────────────────────────────
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RelationshipType } from "@/types";
import type { BlueprintResults } from "@/lib/scoring/types";
import { auditLog } from "@/lib/audit";
import { notifyUser } from "@/lib/notifications/notify";
import { usersAreBlocked } from "@/lib/pairings/blocked";
import { computeMatch, findMatchSession, saveMatchReport } from "@/lib/pairings/match";
import { readResults } from "@/lib/pairings/accept";

export type RequestResult =
  | { ok: true; pairingId?: string }
  | { ok: false; status: 400 | 500; error: string };

/** Strip characters with meaning in PostgREST `.or()` filters; ids are UUIDs. */
const safeId = (id: string) => id.replace(/[%,.()*!]/g, "");

/** Whether two people already have an accepted match (either direction, either mode). */
async function alreadyConnected(service: SupabaseClient, a: string, b: string): Promise<boolean> {
  const { data, error } = await service
    .from("pairings")
    .select("id")
    .or(`and(inviter_user_id.eq.${a},invitee_user_id.eq.${b}),and(inviter_user_id.eq.${b},invitee_user_id.eq.${a})`)
    .neq("status", "pending")
    .limit(1);
  if (error) throw new Error(`Pairings read failed: ${error.message}`);
  return (data ?? []).length > 0;
}

async function latestResults(service: SupabaseClient, userId: string, mode: RelationshipType): Promise<BlueprintResults | null> {
  const sessionId = await findMatchSession(service, mode, userId);
  return sessionId ? readResults(service, sessionId, userId) : null;
}

export async function sendRequest(
  service: SupabaseClient,
  userId: string,
  toUserId: string,
  relationshipType: RelationshipType,
): Promise<RequestResult> {
  const target = safeId(toUserId);
  if (target === userId) return { ok: false, status: 400, error: "You cannot connect with yourself." };

  // Same copy as an unavailable user so the caller cannot learn a block exists.
  try {
    if (await usersAreBlocked(service, userId, target)) return { ok: false, status: 400, error: "This user is no longer available." };
    if (await alreadyConnected(service, userId, target)) return { ok: false, status: 400, error: "You're already connected." };
  } catch (err) {
    console.error("[connections] Send check error:", err);
    return { ok: false, status: 500, error: "Could not send request." };
  }

  const { data: existing } = await service
    .from("connection_requests")
    .select("id")
    .or(`and(from_user_id.eq.${userId},to_user_id.eq.${target}),and(from_user_id.eq.${target},to_user_id.eq.${userId})`)
    .eq("status", "pending")
    .limit(1);
  if (existing?.length) return { ok: false, status: 400, error: "A request is already pending." };

  const { error } = await service.from("connection_requests").insert({ from_user_id: userId, to_user_id: target, relationship_type: relationshipType });
  if (error) {
    console.error("[connections] Insert error:", error.message);
    // The partial unique index (migration 043) catches a concurrent duplicate.
    return error.code === "23505"
      ? { ok: false, status: 400, error: "A request is already pending." }
      : { ok: false, status: 500, error: "Could not send request." };
  }

  const { data: profile } = await service.from("profiles").select("display_name,full_name").eq("id", userId).maybeSingle();
  const name = profile?.display_name ?? profile?.full_name ?? "Someone";
  await notifyUser(service, target, "connection_request", "New connection request", `${name} would like to connect with you.`, {
    from_user_id: userId,
    href: "/dashboard/requests",
  });
  return { ok: true };
}

export async function respondToRequest(service: SupabaseClient, userId: string, requestId: string, accept: boolean): Promise<RequestResult> {
  const { data: req } = await service
    .from("connection_requests")
    .select("id,from_user_id,to_user_id,status,relationship_type")
    .eq("id", requestId)
    .eq("to_user_id", userId)
    .maybeSingle();
  if (!req || req.status !== "pending") return { ok: false, status: 400, error: "Request not found or already handled." };

  // A blocked pair gets no further access, so decline is refused too. Same
  // copy as an unavailable request; fail closed.
  try {
    if (await usersAreBlocked(service, userId, req.from_user_id)) return { ok: false, status: 400, error: "This request is no longer available." };
  } catch (err) {
    console.error("[connections] Block check error:", err);
    return { ok: false, status: 500, error: "Could not update request." };
  }

  /** Move the request out of pending; false when someone else already did. */
  const claim = async (status: "accepted" | "declined"): Promise<boolean | "error"> => {
    const { data, error } = await service.from("connection_requests").update({ status }).eq("id", requestId).eq("status", "pending").select("id");
    if (error) {
      console.error("[connections] Status update error:", error.message);
      return "error";
    }
    return (data ?? []).length > 0;
  };

  if (!accept) {
    const claimed = await claim("declined");
    if (claimed === "error") return { ok: false, status: 500, error: "Could not update request." };
    return claimed ? { ok: true } : { ok: false, status: 400, error: "Request not found or already handled." };
  }

  // Everything that can fail runs before the request is marked accepted.
  const relationshipType: RelationshipType = req.relationship_type === "platonic" ? "platonic" : "romantic";
  let fromResults: BlueprintResults | null;
  let toResults: BlueprintResults | null;
  let match;
  try {
    if (await alreadyConnected(service, req.from_user_id, userId)) return { ok: false, status: 400, error: "You're already connected." };
    [fromResults, toResults] = await Promise.all([
      latestResults(service, req.from_user_id, relationshipType),
      latestResults(service, userId, relationshipType),
    ]);
    if (!fromResults || !toResults) return { ok: false, status: 400, error: "Both users must have completed their Blueprint." };
    match = await computeMatch(
      service,
      relationshipType,
      { userId: req.from_user_id, sessionId: fromResults.sessionId, results: fromResults },
      { userId, sessionId: toResults.sessionId, results: toResults },
    );
  } catch (err) {
    console.error("[connections] Match error:", err);
    return { ok: false, status: 500, error: "Could not update request." };
  }

  // Claiming first means a double tap or two devices create one pairing.
  const claimed = await claim("accepted");
  if (claimed === "error") return { ok: false, status: 500, error: "Could not update request." };
  if (!claimed) return { ok: false, status: 400, error: "Request not found or already handled." };

  const { data: pairing, error: pairingError } = await service
    .from("pairings")
    .insert({
      invite_code: crypto.randomUUID(),
      inviter_user_id: req.from_user_id,
      inviter_session_id: fromResults.sessionId,
      invitee_user_id: userId,
      invitee_session_id: toResults.sessionId,
      status: "completed",
      relationship_type: relationshipType,
      alignment_results: match.alignment,
    })
    .select("id")
    .single();
  if (pairingError || !pairing) {
    console.error("[connections] Pairing insert error:", pairingError?.message);
    // Put the request back so it can be accepted again.
    await service.from("connection_requests").update({ status: "pending" }).eq("id", requestId);
    return { ok: false, status: 500, error: "Failed to create pairing." };
  }

  // Best-effort: a report failure must not undo acceptance.
  await saveMatchReport(service, pairing.id, match);
  await auditLog(service, userId, "connection.accept", "pairings", pairing.id, { request_id: requestId });
  await notifyUser(service, req.from_user_id, "connection_accepted", "Connection accepted", "Your connection request was accepted. Your Alignment Match is ready.", {
    pairing_id: pairing.id,
    href: `/dashboard/pairings/${pairing.id}`,
  });
  return { ok: true, pairingId: pairing.id };
}
