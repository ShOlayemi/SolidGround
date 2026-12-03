// notifyUser: one path for web and mobile, including the phone push.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockSupabase } from "@/lib/__tests__/helpers/supabaseMock";
import * as push from "@/lib/notifications/push";
import { notifyUser } from "../notify";

// A spy, not mock.module: module mocks are process-wide and would replace
// the real sender in push.test.ts.
const pushes: Array<{ userId: string; type: string }> = [];
let spy: { mockRestore(): void };

describe("notifyUser", () => {
  beforeEach(() => {
    mockSupabase.reset();
    pushes.length = 0;
    spy = vi.spyOn(push, "sendPushForUser").mockImplementation(async (_c: unknown, userId: string, payload: push.PushPayload) => {
      pushes.push({ userId, type: payload.type });
    });
  });
  afterEach(() => spy.mockRestore());

  it("writes the notification and sends a push", async () => {
    await notifyUser(mockSupabase.client as never, "user-b", "invite_accepted", "Partner invite accepted", "Ready.", { pairing_id: "p1" });
    expect(mockSupabase.rpcCalls).toEqual([
      {
        fn: "create_notification_for_user",
        args: {
          target_user_id: "user-b",
          notification_type: "invite_accepted",
          notification_title: "Partner invite accepted",
          notification_message: "Ready.",
          notification_data: { pairing_id: "p1" },
        },
      },
    ]);
    expect(pushes).toEqual([{ userId: "user-b", type: "invite_accepted" }]);
  });

  it("sends nothing when the person turned that notification off", async () => {
    mockSupabase.seed("profiles", [{ id: "user-b", notification_preferences: { in_app: { invite_accepted: false } } }]);
    await notifyUser(mockSupabase.client as never, "user-b", "invite_accepted", "t", "m");
    expect(mockSupabase.rpcCalls).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it("never throws", async () => {
    mockSupabase.failTable("profiles", "db down");
    await expect(notifyUser(mockSupabase.client as never, "user-b", "x", "t", "m")).resolves.toBeUndefined();
  });
});
