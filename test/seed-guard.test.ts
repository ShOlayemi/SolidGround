import { describe, it, expect } from "vitest";
import { assertSafeToSeed, DEMO_EMAILS } from "../scripts/seed-guard";

const PASSWORD = "a-private-demo-password";

describe("assertSafeToSeed", () => {
  it("allows an empty database or one with only demo accounts", () => {
    expect(() => assertSafeToSeed(PASSWORD, [])).not.toThrow();
    expect(() => assertSafeToSeed(PASSWORD, DEMO_EMAILS.map((e) => e.toUpperCase()))).not.toThrow();
  });

  it("refuses a database with any other account", () => {
    expect(() => assertSafeToSeed(PASSWORD, [...DEMO_EMAILS, "person@example.com"])).toThrow("1 non-demo account");
    expect(() => assertSafeToSeed(PASSWORD, [undefined])).toThrow("non-demo account");
  });

  it("refuses a missing or short password", () => {
    expect(() => assertSafeToSeed(undefined, [])).toThrow("SEED_DEMO_PASSWORD");
    expect(() => assertSafeToSeed("short", [])).toThrow("SEED_DEMO_PASSWORD");
  });
});
