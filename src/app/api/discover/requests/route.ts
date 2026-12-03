// ──────────────────────────────────────────────────────────────
// SolidGround AI — Mobile Discover Send Request API (ADD for mobile client)
// ──────────────────────────────────────────────────────────────
// MOBILE-CLIENT ADD (owner-approved, Sprint 10 / S10-b): a bearer-token
// endpoint for the React Native app to send a connection request in
// Discover. NEW route only — no existing web-app behavior, file,
// migration, or RLS policy is touched.
//
// WHY SERVER-SIDE: web sendConnectionRequest (src/lib/connections/actions.ts)
// is a server action that enforces block + duplicate checks on the service
// client. A native client cannot invoke server actions, and a raw client
// RLS INSERT would skip both the block check (blocked_users RLS is
// own-row-only, so a client can't see "the other user blocked me") and the
// duplicate pre-check. This route reproduces the action for the mobile
// bearer-token caller with all authorization at the service layer.
//
// MOBILE CONSUMER CONTRACT:
//   POST /api/discover/requests
//   Authorization: Bearer <supabase access token>
//   Body: { "toUserId": "uuid", "relationshipType"?: "romantic" | "platonic" }
//   200 { "success": true }
//   400 { "error": "..." }  self-connect / already pending / unavailable /
//                           bad relationshipType
//   401 { "error": "..." }  missing or invalid token
//   500 { "error": "..." }  server failure (never a raw DB error)
//
// The steps live in src/lib/connections/requests.ts, shared with the web's
// sendConnectionRequest: refuses blocked users and people already connected,
// inserts a pending request (one per pair, migration 043), then notifies the
// target (in-app + push, honouring their in-app preference).
// ──────────────────────────────────────────────────────────────
import { createServiceClient } from "@/lib/supabase/server";
import { authenticateRequest, json, optionsResponse } from "@/lib/pairings/mobile-api";
import { sendRequest } from "@/lib/connections/requests";

export const runtime = "nodejs";

/** CORS preflight. */
export async function OPTIONS() {
  return optionsResponse();
}

/** POST /api/discover/requests — send a connection request (shared with the web). */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return auth.response;

  let toUserId: unknown;
  let relationshipType: unknown;
  try {
    const body = (await request.json()) as { toUserId?: unknown; relationshipType?: unknown };
    toUserId = body?.toUserId;
    relationshipType = body?.relationshipType;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (typeof toUserId !== "string" || toUserId.trim().length === 0) {
    return json({ error: "toUserId is required." }, 400);
  }
  const target = toUserId.trim();
  // The id is interpolated into PostgREST filters; accept UUIDs only.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target)) {
    return json({ error: "toUserId must be a valid UUID." }, 400);
  }
  if (relationshipType !== undefined && relationshipType !== "romantic" && relationshipType !== "platonic") {
    return json({ error: "relationshipType must be 'romantic' or 'platonic'." }, 400);
  }

  const result = await sendRequest(await createServiceClient(), auth.userId, target, relationshipType === "platonic" ? "platonic" : "romantic");
  return result.ok ? json({ success: true }, 200) : json({ error: result.error }, result.status);
}
