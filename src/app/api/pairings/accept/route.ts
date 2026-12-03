// ──────────────────────────────────────────────────────────────
// SolidGround AI — Mobile Pairing Accept API (ADD for mobile client)
// ──────────────────────────────────────────────────────────────
// MOBILE-CLIENT ADD (owner-approved, Sprint 6 / S6-1): a bearer-token
// endpoint for the React Native app to accept a pending pairing by its
// 8-char invite code. NEW route only — no existing web-app behavior,
// file, migration, or RLS policy is touched.
//
// WHY SERVER-SIDE: pairings.invitee_user_id is NULL until accept, so the
// pairings UPDATE policy (auth.uid() = inviter OR invitee) excludes the
// recipient — a client-side (anon-key) accept is blocked by RLS. The web
// app performs accept server-side via its service client (acceptInvite in
// src/lib/pairings/actions.ts); this route composes the SAME steps for
// the mobile bearer-token caller. It also honors the privacy rule that
// the mobile client NEVER queries pairings by code with the anon key (the
// "pending pairing by code" policy would leak every pairing column to
// anyone holding the code): the code is resolved ONLY by the service
// client here, and the response exposes only { success, pairingId }.
//
// MOBILE CONSUMER CONTRACT:
//   POST /api/pairings/accept
//   Authorization: Bearer <supabase access token>
//   Body: { "inviteCode": "36-char-uuid" }
//   200 { "success": true, "pairingId": "uuid" }
//   400 { "error": "..." }  bad body / invite no longer available /
//                           expired / own invite / no completed blueprint
//   401 { "error": "..." }  missing or invalid token
//   404 { "error": "..." }  invite code not found
//   500 { "error": "..." }  server failure (never a raw DB error)
//
// The steps live in src/lib/pairings/accept.ts, shared with the web's
// acceptInvite: pairing → 'completed' only while still pending (so two
// accepts cannot both succeed); invitation row → 'accepted' (backfilled for
// older web invites); report saved; inviter notified (in-app + push); audit.
// ──────────────────────────────────────────────────────────────
import { createServiceClient } from "@/lib/supabase/server";
import { authenticateRequest, json, optionsResponse } from "@/lib/pairings/mobile-api";
import { acceptPendingInvite } from "@/lib/pairings/accept";

export const runtime = "nodejs";

/** CORS preflight. */
export async function OPTIONS() {
  return optionsResponse();
}

/** POST /api/pairings/accept — accept a pending pairing by invite code. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return auth.response;

  let rawInviteCode: unknown;
  try {
    rawInviteCode = ((await request.json()) as { inviteCode?: unknown })?.inviteCode;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (typeof rawInviteCode !== "string" || rawInviteCode.trim().length === 0) {
    return json({ error: "inviteCode is required." }, 400);
  }

  // The code is resolved only by the service client; the response never
  // echoes pairing contents.
  const result = await acceptPendingInvite(await createServiceClient(), auth.userId, rawInviteCode.trim());
  return result.ok ? json({ success: true, pairingId: result.pairingId }, 200) : json({ error: result.error }, result.status);
}
