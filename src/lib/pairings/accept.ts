// ──────────────────────────────────────────────────────────────
// SolidGround AI — Accept a pairing invite (web + mobile)
// ──────────────────────────────────────────────────────────────
// The one implementation behind acceptInvite (web action) and
// POST /api/pairings/accept (mobile). The caller authenticates; userId must
// come from auth.getUser() or authenticateRequest, never from the request.
// ──────────────────────────────────────────────────────────────
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlueprintResults } from "@/lib/scoring/types";
import type { RelationshipType } from "@/types";
import { auditLog } from "@/lib/audit";
import { notifyUser } from "@/lib/notifications/notify";
import { usersAreBlocked } from "./blocked";
import { computeMatch, findMatchSession, saveMatchReport, type MatchPerson } from "./match";

export type PairingResult =
  | { ok: true; pairingId: string }
  | { ok: false; status: 400 | 403 | 404 | 500; error: string };

const UNAVAILABLE = "This invite is no longer available.";
const FAILED = "Failed to accept invite.";
const fail = (status: 400 | 403 | 404 | 500, error: string): PairingResult => ({ ok: false, status, error });

/** A user's Blueprint results for one of their sessions (service client). */
export async function readResults(service: SupabaseClient, sessionId: string, userId: string): Promise<BlueprintResults | null> {
  const { data: row, error } = await service
    .from("blueprint_results")
    .select("session_id, user_id, category_results, overall_score, overall_confidence, created_at, updated_at")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !row) return null;
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    categoryResults: row.category_results,
    overallScore: row.overall_score,
    overallConfidence: row.overall_confidence,
    completedAt: row.updated_at ?? row.created_at,
  };
}

export async function acceptPendingInvite(service: SupabaseClient, userId: string, inviteCode: string): Promise<PairingResult> {
  const { data: pairing, error: pairingError } = await service
    .from("pairings")
    .select("id, inviter_user_id, invitee_user_id, inviter_session_id, status, relationship_type, alignment_results")
    .eq("invite_code", inviteCode)
    .single();
  if (pairingError || !pairing) return fail(404, "Invite not found.");
  if (pairing.status !== "pending") return fail(400, UNAVAILABLE);
  if (pairing.inviter_user_id === userId) return fail(400, "You cannot accept your own invite.");

  // Compare the two users directly: a pending pairing has no invitee yet, so
  // pairingIsBlocked() could never match. Same copy as an unavailable invite
  // so the caller cannot learn that a block exists; fail closed on error.
  try {
    if (await usersAreBlocked(service, pairing.inviter_user_id, userId)) return fail(400, UNAVAILABLE);
  } catch (err) {
    console.error("[acceptInvite] Block check error:", err);
    return fail(500, FAILED);
  }

  // Invites created by the mobile app have a lifecycle row with an expiry.
  // Older web invites have none and are backfilled as accepted below.
  const { data: invitation, error: invitationError } = await service
    .from("pairing_invitations")
    .select("id, status, expires_at")
    .eq("invite_token", inviteCode)
    .maybeSingle();
  if (invitationError) {
    console.error("[acceptInvite] Invitation read error:", invitationError.message);
    return fail(500, FAILED);
  }
  if (invitation) {
    if (invitation.status !== "pending") return fail(400, UNAVAILABLE);
    if (new Date(invitation.expires_at).getTime() <= Date.now()) {
      // The pairing stays pending so the inviter can send a new invite.
      await service.from("pairing_invitations").update({ status: "expired" }).eq("id", invitation.id);
      return fail(400, "This invite has expired.");
    }
  }

  // Choose each person's assessment; the inviter's pinned one comes first.
  const relationshipType: RelationshipType = pairing.relationship_type === "platonic" ? "platonic" : "romantic";
  let inviteeSessionId: string | null;
  let inviterSessionId: string;
  try {
    inviteeSessionId = await findMatchSession(service, relationshipType, userId);
    inviterSessionId =
      (await findMatchSession(service, relationshipType, pairing.inviter_user_id, pairing.inviter_session_id)) ??
      pairing.inviter_session_id;
  } catch (err) {
    console.error("[acceptInvite] Session error:", err);
    return fail(500, FAILED);
  }
  if (!inviteeSessionId) return fail(400, "Complete your Compatibility Blueprint before accepting an invite.");

  const inviteeResults = await readResults(service, inviteeSessionId, userId);
  if (!inviteeResults) return fail(400, "Your results are not ready. Please compute your blueprint first.");

  // The inviter's results were embedded at invite creation; older invites
  // fall back to blueprint_results.
  let inviterResults =
    ((pairing.alignment_results as Record<string, unknown> | null)?.inviter_results as BlueprintResults | undefined) ??
    (await readResults(service, pairing.inviter_session_id, pairing.inviter_user_id));
  if (!inviterResults) return fail(400, "The inviter's results are not available.");
  if (inviterSessionId !== pairing.inviter_session_id) {
    const other = await readResults(service, inviterSessionId, pairing.inviter_user_id);
    if (other) inviterResults = other;
    else inviterSessionId = pairing.inviter_session_id;
  }

  const inviter: MatchPerson = { userId: pairing.inviter_user_id, sessionId: inviterSessionId, results: inviterResults };
  let match;
  try {
    match = await computeMatch(service, relationshipType, inviter, { userId, sessionId: inviteeSessionId, results: inviteeResults });
  } catch (err) {
    console.error("[acceptInvite] Match error:", err);
    return fail(500, FAILED);
  }

  // Only a still-pending invite with no invitee can be completed, so two
  // people accepting at once cannot both succeed.
  const { data: claimed, error: updateError } = await service
    .from("pairings")
    .update({ invitee_user_id: userId, invitee_session_id: inviteeSessionId, status: "completed", alignment_results: match.alignment })
    .eq("id", pairing.id)
    .eq("status", "pending")
    .is("invitee_user_id", null)
    .select("id");
  if (updateError) {
    console.error("[acceptInvite] Pairing update error:", updateError.message);
    return fail(500, FAILED);
  }
  if (!claimed?.length) return fail(400, UNAVAILABLE);

  // Best-effort from here: the pairing is accepted.
  const now = new Date().toISOString();
  const { error: invitationWriteError } = invitation
    ? await service.from("pairing_invitations").update({ status: "accepted", accepted_at: now }).eq("id", invitation.id)
    : await service.from("pairing_invitations").insert({
        pairing_id: pairing.id,
        inviter_user_id: pairing.inviter_user_id,
        invite_token: inviteCode,
        status: "accepted",
        accepted_at: now,
      });
  if (invitationWriteError) console.error("[acceptInvite] Invitation write error:", invitationWriteError.message);

  await saveMatchReport(service, pairing.id, match);
  await auditLog(service, userId, "pairing.accept", "pairings", pairing.id, {
    invite_code: inviteCode,
    overall_alignment: match.alignment.overallAlignment,
  });
  const label = relationshipType === "platonic" ? "friend" : "partner";
  await notifyUser(
    service,
    pairing.inviter_user_id,
    "invite_accepted",
    `${label.charAt(0).toUpperCase() + label.slice(1)} invite accepted`,
    `Your ${label} has accepted the invitation and your alignment report is ready.`,
    { pairing_id: pairing.id, href: `/dashboard/pairings/${pairing.id}` },
  );
  return { ok: true, pairingId: pairing.id };
}
