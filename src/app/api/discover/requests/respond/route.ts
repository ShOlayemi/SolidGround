// ──────────────────────────────────────────────────────────────
// SolidGround AI — Mobile Discover Respond Request API (ADD for mobile client)
// ──────────────────────────────────────────────────────────────
// MOBILE-CLIENT ADD (owner-approved, Sprint 10 / S10-b): a bearer-token
// endpoint for the React Native app to accept or decline a connection
// request. NEW route only — no existing web-app behavior, file,
// migration, or RLS policy is touched.
//
// WHY SERVER-SIDE: accepting inserts a pairing where the accepter is the
// invitee, which the pairings INSERT policy refuses for a user client, and
// reads both users' answers. The steps live in src/lib/connections/requests.ts,
// shared with the web's respondToConnectionRequest: everything that can fail
// runs before the request leaves pending; only a still-pending request can be
// claimed, so a double tap creates one pairing; people already connected are
// refused; the requester is notified (in-app + push).
//
// MOBILE CONSUMER CONTRACT:
//   POST /api/discover/requests/respond
//   Authorization: Bearer <supabase access token>
//   Body: { "requestId": "uuid", "accept": boolean }
//   200 { "success": true }                       (decline)
//   200 { "success": true, "pairingId": "uuid" }  (accept — pairing created)
//   400 { "error": "..." }  not found / already handled / blocked /
//                           already connected / missing blueprint / bad body
//   401 { "error": "..." }  missing or invalid token
//   500 { "error": "..." }  server failure (never a raw DB error)
// ──────────────────────────────────────────────────────────────
import { createServiceClient } from "@/lib/supabase/server";
import { authenticateRequest, json, optionsResponse } from "@/lib/pairings/mobile-api";
import { respondToRequest } from "@/lib/connections/requests";

export const runtime = "nodejs";

/** CORS preflight. */
export async function OPTIONS() {
  return optionsResponse();
}

/** POST /api/discover/requests/respond — the caller must be the receiver. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return auth.response;

  let requestId: unknown;
  let accept: unknown;
  try {
    const body = (await request.json()) as { requestId?: unknown; accept?: unknown };
    requestId = body?.requestId;
    accept = body?.accept;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (typeof requestId !== "string" || requestId.trim().length === 0) {
    return json({ error: "requestId is required." }, 400);
  }
  if (typeof accept !== "boolean") {
    return json({ error: "accept must be a boolean." }, 400);
  }

  const result = await respondToRequest(await createServiceClient(), auth.userId, requestId.trim(), accept);
  if (!result.ok) return json({ error: result.error }, result.status);
  return json(result.pairingId ? { success: true, pairingId: result.pairingId } : { success: true }, 200);
}
