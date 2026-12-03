// ──────────────────────────────────────────────────────────────
// SolidGround AI — Mobile Pairing Disconnect API (ADD for mobile client)
// ──────────────────────────────────────────────────────────────
// MOBILE-CLIENT ADD (owner-approved, Sprint 6 / S6-1): a bearer-token
// endpoint for the React Native app to disconnect a completed pairing.
// NEW route only — no existing web-app behavior, file, migration, or RLS
// policy is touched.
//
// WHY SERVER-SIDE: pairings has NO DELETE policy at all (migration 008
// deliberately grants SELECT/INSERT/UPDATE only), so a client-side delete
// is blocked by RLS. This route deletes with the service client after
// verifying the caller is a participant. Deleting the pairing CASCADES to
// pairing_messages, comparison_reports, and pairing_invitations (all
// reference pairings(id) ON DELETE CASCADE). Blueprint/assessment data is
// NEVER touched — each partner keeps their own Compatibility Blueprint.
//
// MOBILE CONSUMER CONTRACT:
//   POST /api/pairings/disconnect
//   Authorization: Bearer <supabase access token>
//   Body: { "pairingId": "uuid" }
//   200 { "success": true }
//   400 { "error": "..." }  bad body
//   401 { "error": "..." }  missing or invalid token
//   403 { "error": "..." }  authenticated but not a participant
//   404 { "error": "..." }  pairing not found
//   500 { "error": "..." }  server failure (never a raw DB error)
// ──────────────────────────────────────────────────────────────
import { createServiceClient } from "@/lib/supabase/server";
import { authenticateRequest, json, optionsResponse } from "@/lib/pairings/mobile-api";
import { removePairing } from "@/lib/pairings/remove";

export const runtime = "nodejs";

/** CORS preflight. */
export async function OPTIONS() {
  return optionsResponse();
}

/** POST /api/pairings/disconnect — delete a pairing the caller belongs to (shared with the web). */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return auth.response;

  let rawPairingId: unknown;
  try {
    rawPairingId = ((await request.json()) as { pairingId?: unknown })?.pairingId;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (typeof rawPairingId !== "string" || rawPairingId.trim().length === 0) {
    return json({ error: "pairingId is required." }, 400);
  }

  const result = await removePairing(await createServiceClient(), auth.userId, rawPairingId.trim());
  return result.ok ? json({ success: true }, 200) : json({ error: result.error }, result.status);
}
