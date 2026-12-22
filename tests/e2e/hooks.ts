import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const PW = "Tst-Passw0rd!91";

export async function seedUser(request: APIRequestContext, email: string, role: "customer" | "staff" | "admin", password = PW) {
  const res = await request.post("/api/test/users", { data: { email, role, password } });
  expect(res.ok(), await res.text()).toBeTruthy();
}

export async function mailbox(request: APIRequestContext, to: string) {
  const res = await request.get(`/api/test/mailbox?to=${encodeURIComponent(to)}`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as { template: string; subject: string; body: string }[];
}

export async function userRows(request: APIRequestContext, email: string) {
  const res = await request.get(`/api/test/users?email=${encodeURIComponent(email)}`);
  return (await res.json()) as { email: string; passwordHash: string; role: string; emailVerifiedAt: string | null }[];
}

export async function setClock(request: APIRequestContext, body: { offsetMs?: number; advanceMs?: number }) {
  const res = await request.post("/api/test/clock", { data: body });
  expect(res.ok()).toBeTruthy();
}

export function linkFrom(body: string, path: string): string {
  const m = body.match(new RegExp(`https?://[^\\s]+${path.replace("/", "\\/")}\\?token=[A-Za-z0-9_-]+`));
  if (!m) throw new Error(`no ${path} link in mail: ${body}`);
  return m[0];
}

export async function signInUi(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function signOutUi(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
}
