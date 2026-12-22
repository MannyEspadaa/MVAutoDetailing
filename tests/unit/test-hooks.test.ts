import { describe, it, expect, afterEach } from "vitest";

// The test hooks must never answer unless TEST_HOOKS=1 and the embedded database is in use.
describe("test hooks are off outside the test environment", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  async function call(method: "GET" | "POST") {
    const mod = await import("@app/api/test/[hook]/route");
    const ctx = { params: Promise.resolve({ hook: "users" }) };
    return method === "GET" ? mod.GET({} as never, ctx) : mod.POST({} as never, ctx);
  }

  it("404 when TEST_HOOKS is not set", async () => {
    delete process.env.TEST_HOOKS;
    expect((await call("GET")).status).toBe(404);
    expect((await call("POST")).status).toBe(404);
  });

  it("404 when TEST_HOOKS=1 but a PostgreSQL DATABASE_URL is configured", async () => {
    process.env.TEST_HOOKS = "1";
    process.env.DATABASE_URL = "postgres://example.invalid/db";
    expect((await call("GET")).status).toBe(404);
    expect((await call("POST")).status).toBe(404);
  });
});
