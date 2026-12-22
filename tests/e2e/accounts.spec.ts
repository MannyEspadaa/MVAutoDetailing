import { test, expect } from "@playwright/test";
import { PW, seedUser, mailbox, userRows, setClock, linkFrom, signInUi, signOutUi } from "./hooks";

test.beforeEach(async ({ request }) => {
  await setClock(request, { offsetMs: 0 });
});

test("TC-009 — a visitor registers, verifies their email and signs in", async ({ page, request }) => {
  const email = "newcust01@example.test";
  await page.goto("/register");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PW);
  await page.getByRole("button", { name: "Create account" }).click();
  // Step 1: the system says a verification email was sent.
  await expect(page.getByRole("status")).toContainText("sent a verification email");

  // Step 2: one verification email has arrived.
  const mail = (await mailbox(request, email)).filter((m) => m.template === "verify_email");
  expect(mail).toHaveLength(1);

  // Step 3: the link shows the account as verified.
  await page.goto(linkFrom(mail[0].body, "/verify"));
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
  expect((await userRows(request, email))[0].emailVerifiedAt).not.toBeNull();

  // Step 4: sign in opens the customer dashboard.
  await signInUi(page, email, PW);
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "Customer dashboard" })).toBeVisible();
});

test("TC-010 — registration refused for a duplicate or malformed email", async ({ page, request }) => {
  await seedUser(request, "taken01@example.test", "customer");
  const rows = [
    { email: "taken01@example.test", error: /already exists/ },
    { email: "not-an-email", error: /valid email/ },
  ];
  for (const row of rows) {
    await page.goto("/register");
    await page.getByLabel("Email").fill(row.email);
    await page.getByLabel("Password").fill(PW);
    await page.getByRole("button", { name: "Create account" }).click();
    // The error is shown on the email field (tied to it by aria-describedby).
    await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#f-email-err")).toHaveText(row.error);
  }
  // Step 2: only the original account exists.
  expect(await userRows(request, "taken01@example.test")).toHaveLength(1);
  expect(await userRows(request, "not-an-email")).toHaveLength(0);
});

test("TC-011 — each role signs in to its own dashboard; a wrong password is refused", async ({ page, request }) => {
  await seedUser(request, "cust01@example.test", "customer");
  await seedUser(request, "staff01@example.test", "staff");
  await seedUser(request, "admin01@example.test", "admin");

  await signInUi(page, "cust01@example.test", PW);
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "Customer dashboard" })).toBeVisible();
  await signOutUi(page);

  await signInUi(page, "staff01@example.test", PW);
  await expect(page).toHaveURL(/\/admin\/jobs$/);
  await expect(page.getByRole("heading", { name: "My jobs" })).toBeVisible();
  await signOutUi(page);

  await signInUi(page, "admin01@example.test", PW);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await signOutUi(page);

  await signInUi(page, "cust01@example.test", "Wrong-Pass-1");
  await expect(page.locator(".form-error")).toContainText("incorrect");
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount/); // no dashboard opened
});

test("TC-012 — a customer resets a forgotten password", async ({ page, request }) => {
  const email = "cust02@example.test";
  await seedUser(request, email, "customer", "Old-Passw0rd!1");

  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText("reset the password");

  const reset = (await mailbox(request, email)).filter((m) => m.template === "reset_password");
  expect(reset).toHaveLength(1);
  await page.goto(linkFrom(reset[0].body, "/reset-password"));
  await page.getByLabel("New password").fill("New-Passw0rd!2");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status")).toContainText("password has been changed");

  await signInUi(page, email, "Old-Passw0rd!1");
  await expect(page.locator(".form-error")).toContainText("incorrect");

  await signInUi(page, email, "New-Passw0rd!2");
  await expect(page).toHaveURL(/\/account$/);
});

test("TC-013 step 1 — the stored password is an Argon2 hash", async ({ page, request }) => {
  const email = "hashcheck@example.test";
  await page.goto("/register");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PW);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  const [row] = await userRows(request, email);
  expect(row.passwordHash).not.toBe(PW);
  expect(row.passwordHash).toMatch(/^\$argon2id\$v=19\$/);
});

test("TC-014 — sign-in is locked after 5 failures for 15 minutes; idle sessions expire", async ({ page, request }) => {
  const email = "ratelimit@example.test";
  await seedUser(request, email, "customer");
  for (let i = 0; i < 5; i++) {
    await signInUi(page, email, `Wrong-Pass-${i}`);
    await expect(page.locator(".form-error")).toContainText("incorrect");
  }
  await signInUi(page, email, "Wrong-Pass-x");
  await expect(page.locator(".form-error")).toContainText("Too many sign-in attempts");
  await signInUi(page, email, PW); // right password, still inside the lockout
  await expect(page.locator(".form-error")).toContainText("Too many sign-in attempts");

  await setClock(request, { advanceMs: 15 * 60_000 + 1000 });
  await signInUi(page, email, PW);
  await expect(page).toHaveURL(/\/account$/);

  // Session lifetime: 30 minutes idle (D-10).
  await setClock(request, { advanceMs: 29 * 60_000 });
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Customer dashboard" })).toBeVisible();
  await setClock(request, { advanceMs: 31 * 60_000 });
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount/);
});
