// The pairing fixes: simultaneous accepts, invite expiry on the web, removing
// a match from the web, and connection requests (double accept, reconnecting,
// already connected).
import { describe, it, expect, beforeEach } from "vitest";
import { mockSupabase } from "@/lib/__tests__/helpers/supabaseMock";
import { acceptInvite, createInvite, disconnectPairing } from "@/lib/pairings/actions";
import { acceptPendingInvite } from "@/lib/pairings/accept";
import { respondToRequest, sendRequest } from "@/lib/connections/requests";
import { respondToConnectionRequest, sendConnectionRequest } from "@/lib/connections/actions";
import { makeAnswerRows, makeBlueprintResults } from "@/lib/__tests__/helpers/blueprintFixture";

const [A, B, C] = ["user-a", "user-b", "user-c"];
const service = () => mockSupabase.client as never;

function seedPerson(userId: string) {
  const sessionId = `session-${userId}`;
  const results = makeBlueprintResults(userId, sessionId);
  mockSupabase.seed("assessment_sessions", [{ id: sessionId, user_id: userId, status: "completed", completed_at: "2026-08-01T10:00:00.000Z" }]);
  mockSupabase.seed("assessment_answers", makeAnswerRows(sessionId));
  mockSupabase.seed("blueprint_results", [
    {
      session_id: sessionId,
      user_id: userId,
      category_results: results.categoryResults,
      overall_score: results.overallScore,
      overall_confidence: results.overallConfidence,
      created_at: "2026-08-01T10:00:00.000Z",
    },
  ]);
}

async function inviteFromA(): Promise<string> {
  mockSupabase.setSession(A);
  const invite = await createInvite(`session-${A}`);
  return invite.inviteCode!;
}

beforeEach(() => {
  mockSupabase.reset();
  for (const id of [A, B, C]) seedPerson(id);
});

describe("accepting an invite", () => {
  it("lets only one of two simultaneous accepts succeed", async () => {
    const code = await inviteFromA();
    const [first, second] = await Promise.all([acceptPendingInvite(service(), B, code), acceptPendingInvite(service(), C, code)]);

    expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
    const loser = first.ok ? second : first;
    expect(loser).toEqual({ ok: false, status: 400, error: "This invite is no longer available." });
    const pairing = mockSupabase.tables.pairings[0];
    expect(pairing.invitee_user_id).toBe(first.ok ? B : C);
    expect(mockSupabase.tables.comparison_reports).toHaveLength(1);
  });

  it("refuses an expired invite on the web and keeps the pairing pending", async () => {
    const code = await inviteFromA();
    mockSupabase.seed("pairing_invitations", [{ id: "inv-1", invite_token: code, status: "pending", expires_at: "2026-01-01T00:00:00.000Z" }]);

    mockSupabase.setSession(B);
    expect(await acceptInvite(code)).toEqual({ success: false, error: "This invite has expired." });
    expect(mockSupabase.tables.pairing_invitations[0].status).toBe("expired");
    expect(mockSupabase.tables.pairings[0].status).toBe("pending");
  });

  it("refuses a cancelled invite on the web", async () => {
    const code = await inviteFromA();
    mockSupabase.seed("pairing_invitations", [{ id: "inv-1", invite_token: code, status: "revoked", expires_at: "2099-01-01T00:00:00.000Z" }]);
    mockSupabase.setSession(B);
    expect((await acceptInvite(code)).error).toBe("This invite is no longer available.");
  });

  it("records the invitation as accepted", async () => {
    const code = await inviteFromA();
    mockSupabase.setSession(B);
    expect((await acceptInvite(code)).success).toBe(true);
    expect(mockSupabase.tables.pairing_invitations).toEqual([
      expect.objectContaining({ invite_token: code, status: "accepted", inviter_user_id: A }),
    ]);
    // The inviter is notified through the service-role RPC.
    expect(mockSupabase.rpcCalls.map((c) => c.args.notification_type)).toContain("invite_accepted");
  });
});

describe("removing a match on the web", () => {
  async function matched(): Promise<string> {
    const code = await inviteFromA();
    mockSupabase.setSession(B);
    return (await acceptInvite(code)).pairingId!;
  }

  it("lets either person remove it, keeping their Blueprints", async () => {
    const id = await matched();
    mockSupabase.setSession(A);
    expect(await disconnectPairing(id)).toEqual({ success: true });
    expect(mockSupabase.tables.pairings).toHaveLength(0);
    expect(mockSupabase.tables.blueprint_results).toHaveLength(3);
    expect(mockSupabase.tables.audit_logs.map((r) => r.action)).toContain("pairing.disconnect");
  });

  it("refuses anyone else", async () => {
    const id = await matched();
    mockSupabase.setSession(C);
    expect(await disconnectPairing(id)).toEqual({ success: false, error: "You are not a partner in this pairing." });
    expect(mockSupabase.tables.pairings).toHaveLength(1);
  });
  // Blocked pairings: covered by src/app/api/pairings/__tests__/blocked-enforcement.test.ts.
});

describe("connection requests", () => {
  it("creates one pairing when a request is accepted twice at once", async () => {
    await sendRequest(service(), A, B, "romantic");
    const id = mockSupabase.tables.connection_requests[0].id as string;
    const results = await Promise.all([respondToRequest(service(), B, id, true), respondToRequest(service(), B, id, true)]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(mockSupabase.tables.pairings).toHaveLength(1);
    expect(mockSupabase.tables.connection_requests[0].status).toBe("accepted");
  });

  it("lets people reconnect after removing a match", async () => {
    mockSupabase.setSession(A);
    expect((await sendConnectionRequest(B)).success).toBe(true);
    mockSupabase.setSession(B);
    const first = await respondToConnectionRequest(mockSupabase.tables.connection_requests[0].id as string, true);
    expect(first.success).toBe(true);

    mockSupabase.setSession(A);
    expect(await sendConnectionRequest(B)).toEqual({ success: false, error: "You're already connected." });
    await disconnectPairing(first.pairingId!);

    expect((await sendConnectionRequest(B)).success).toBe(true);
    const second = mockSupabase.tables.connection_requests.find((r) => r.status === "pending")!;
    mockSupabase.setSession(B);
    expect((await respondToConnectionRequest(second.id as string, true)).success).toBe(true);
    expect(mockSupabase.tables.pairings).toHaveLength(1);
  });

  it("refuses to accept when the two are already connected another way", async () => {
    await sendRequest(service(), A, B, "romantic");
    const id = mockSupabase.tables.connection_requests[0].id as string;
    // Meanwhile they connect through an invite link.
    const code = await inviteFromA();
    await acceptPendingInvite(service(), B, code);

    expect(await respondToRequest(service(), B, id, true)).toEqual({ ok: false, status: 400, error: "You're already connected." });
    expect(mockSupabase.tables.pairings).toHaveLength(1);
    expect(mockSupabase.tables.connection_requests[0].status).toBe("pending");
  });

  it("notifies the requester through the service-role RPC", async () => {
    await sendRequest(service(), A, B, "romantic");
    await respondToRequest(service(), B, mockSupabase.tables.connection_requests[0].id as string, true);
    expect(mockSupabase.rpcCalls.map((c) => c.args.notification_type)).toEqual(["connection_request", "connection_accepted"]);
  });
});
