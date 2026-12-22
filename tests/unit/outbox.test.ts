import { describe, it, expect, afterEach } from "vitest";
import { getDb } from "@/db";
import { outbox } from "@/db/schema";
import { sendEmail, redactTokens, devMailboxEnabled } from "@/lib/notify/outbox";

// Review F-7.
describe("dev mailbox and token redaction", () => {
  afterEach(() => {
    delete process.env.MAIL_TRANSPORT;
  });

  it("the dev mailbox exists only with the outbox transport", () => {
    expect(devMailboxEnabled()).toBe(true);
    process.env.MAIL_TRANSPORT = "smtp";
    expect(devMailboxEnabled()).toBe(false);
  });

  it("redacts link tokens", () => {
    expect(redactTokens("go to https://x.test/reset-password?token=abc_DEF-123 now")).toBe(
      "go to https://x.test/reset-password?token=[redacted] now",
    );
  });

  it("stored copies keep no live token once a real transport is configured", async () => {
    process.env.MAIL_TRANSPORT = "smtp";
    const db = await getDb();
    await sendEmail(db, { to: "a@example.test", template: "t", subject: "s", body: "link /verify?token=secretTOKEN123" });
    const [row] = await db.select().from(outbox);
    expect(row.body).not.toContain("secretTOKEN123");
  });
});
