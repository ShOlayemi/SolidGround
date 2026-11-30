import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mockSupabase } from "@/lib/__tests__/helpers/supabaseMock";
import { makeAdmin } from "@/lib/admin/actions";

const USER = "user-a";
const OWNER = "owner@example.com";
const original = process.env.ADMIN_BOOTSTRAP_EMAIL;

function signIn(email: string, confirmed = true) {
  mockSupabase.setSession(USER, email);
  if (confirmed) Object.assign(mockSupabase.session!.user, { email_confirmed_at: "2026-08-01T10:00:00.000Z" });
}
const role = () => mockSupabase.tables.profiles.find((p) => p.id === USER)?.role;

describe("makeAdmin", () => {
  beforeEach(() => {
    mockSupabase.reset().seed("profiles", [{ id: USER, role: "user" }]);
    process.env.ADMIN_BOOTSTRAP_EMAIL = OWNER;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL;
    else process.env.ADMIN_BOOTSTRAP_EMAIL = original;
  });

  it("promotes the confirmed, configured email", async () => {
    signIn("Owner@Example.com");
    expect(await makeAdmin()).toEqual({ success: true });
    expect(role()).toBe("admin");
  });

  it("refuses any other user", async () => {
    signIn("someone@example.com");
    expect((await makeAdmin()).success).toBe(false);
    expect(role()).toBe("user");
  });

  it("refuses an unconfirmed email", async () => {
    signIn(OWNER, false);
    expect((await makeAdmin()).success).toBe(false);
    expect(role()).toBe("user");
  });

  it("refuses everyone when no email is configured", async () => {
    for (const value of [undefined, " "]) {
      if (value === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL;
      else process.env.ADMIN_BOOTSTRAP_EMAIL = value;
      signIn(OWNER);
      expect((await makeAdmin()).success).toBe(false);
    }
    expect(role()).toBe("user");
  });

  it("refuses when an admin exists", async () => {
    signIn(OWNER);
    mockSupabase.seed("profiles", [{ id: "admin", role: "admin" }]);
    expect((await makeAdmin()).success).toBe(false);
    expect(role()).toBe("user");
  });

  it("refuses when the admin check fails", async () => {
    signIn(OWNER);
    mockSupabase.failTable("profiles", "db down");
    expect((await makeAdmin()).success).toBe(false);
    expect(role()).toBe("user");
  });
});
