import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { seedUser, signInUi, PW } from "./hooks";

const FIX_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-img-"));

/** Writes a solid-colour test image with the file name the test spec uses (e.g. before-01.jpg). */
export async function fixtureImage(name: string, color: string, width = 1200, height = 800): Promise<string> {
  const file = path.join(FIX_DIR, name);
  if (!fs.existsSync(file)) {
    const img = sharp({ create: { width, height, channels: 3, background: color } });
    await (name.endsWith(".png") ? img.png() : img.jpeg({ quality: 90 })).toFile(file);
  }
  return file;
}

let n = 0;
/** Seeds a fresh admin through the test hook and signs in through the real form. */
export async function signInAdmin(page: Page, request: APIRequestContext): Promise<string> {
  const email = `admin${Date.now()}-${n++}@example.test`;
  await seedUser(request, email, "admin");
  await signInUi(page, email, PW);
  await expect(page).toHaveURL(/\/admin$/);
  return email;
}

export async function signInAs(page: Page, request: APIRequestContext, role: "staff" | "customer"): Promise<string> {
  const email = `${role}${Date.now()}-${n++}@example.test`;
  await seedUser(request, email, role);
  await signInUi(page, email, PW);
  await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  return email;
}

export async function createAddOnUi(page: Page, a: { name: string; price: string; extraMin?: string }) {
  await page.goto("/admin/add-ons");
  await page.getByLabel("Add-on name").fill(a.name);
  await page.getByLabel("Price (USD)").fill(a.price);
  await page.getByLabel("Extra time (minutes)").fill(a.extraMin ?? "0");
  await page.getByRole("button", { name: "Create add-on" }).click();
  await expect(page.getByRole("status")).toContainText(`Add-on "${a.name}" created.`);
}

export type ServiceData = {
  name: string;
  duration: string;
  prices: [string, string, string, string]; // sedan, SUV, truck, van
  inclusions?: string[];
  addOns?: string[];
  photo?: string;
  photoAlt?: string;
  active?: boolean;
};

export async function createServiceUi(page: Page, s: ServiceData) {
  await page.goto("/admin/services/new");
  await page.getByLabel("Service name").fill(s.name);
  await page.getByLabel("What's included").fill((s.inclusions ?? []).join("\n"));
  await page.getByLabel("Duration (minutes)").fill(s.duration);
  const [sedan, suv, truck, van] = s.prices;
  await page.getByLabel("Sedan", { exact: true }).fill(sedan);
  await page.getByLabel("SUV", { exact: true }).fill(suv);
  await page.getByLabel("Truck", { exact: true }).fill(truck);
  await page.getByLabel("Van", { exact: true }).fill(van);
  for (const a of s.addOns ?? []) await page.getByLabel(a, { exact: true }).check();
  if (s.photo) {
    await page.getByLabel("Photo", { exact: true }).setInputFiles(s.photo);
    await page.getByLabel("Photo description").fill(s.photoAlt ?? s.name);
  }
  const active = page.getByLabel("Active (shown on the website and in booking)");
  if (s.active === false) await active.uncheck();
  else await active.check();
  await page.getByRole("button", { name: "Save service" }).click();
  await expect(page).toHaveURL(/\/admin\/services\?saved=/);
}

export function serviceRow(page: Page, name: string) {
  return page.getByTestId(`service-row-${name}`);
}

export async function saveSettingsUi(page: Page, v: { name?: string; phone?: string; address?: string; mobile?: boolean; social?: string; logo?: string; lat?: string; lng?: string }) {
  await page.goto("/admin/settings");
  if (v.name !== undefined) await page.getByLabel("Business name", { exact: true }).fill(v.name);
  if (v.phone !== undefined) await page.getByLabel("Business phone", { exact: true }).fill(v.phone);
  if (v.address !== undefined) await page.getByLabel("Address", { exact: true }).fill(v.address);
  if (v.lat !== undefined) await page.getByLabel("Map latitude", { exact: true }).fill(v.lat);
  if (v.lng !== undefined) await page.getByLabel("Map longitude", { exact: true }).fill(v.lng);
  if (v.mobile !== undefined) await page.getByLabel(/We offer mobile detailing/).setChecked(v.mobile);
  if (v.social !== undefined) await page.getByLabel("Social links", { exact: true }).fill(v.social);
  if (v.logo) await page.getByLabel(/^(Replace logo|Logo)$/).setInputFiles(v.logo);
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
}

export async function saveHoursUi(page: Page, hours: Partial<Record<"Monday" | "Tuesday" | "Wednesday" | "Thursday" | "Friday" | "Saturday" | "Sunday", [string, string] | "closed">>) {
  // A-17: one set of business hours, kept on the Availability page (UC-15), drives the website too.
  await page.goto("/admin/availability");
  for (const [day, v] of Object.entries(hours)) {
    const closed = page.getByLabel(`${day} closed`);
    if (v === "closed") await closed.check();
    else {
      await closed.uncheck();
      await page.getByLabel(`${day} opens`).fill(v![0]);
      await page.getByLabel(`${day} closes`).fill(v![1]);
    }
  }
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Hours saved." })).toBeVisible();
}

export async function addFaqUi(page: Page, q: string, a: string) {
  await page.goto("/admin/content");
  await page.getByLabel("Question", { exact: true }).fill(q);
  await page.getByLabel("Answer", { exact: true }).fill(a);
  await page.getByRole("button", { name: "Add question" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Question added." })).toBeVisible();
}

export async function addGalleryPairUi(page: Page, p: { before: string; after: string; caption: string }) {
  await page.goto("/admin/gallery");
  await page.getByLabel("Before photo", { exact: true }).setInputFiles(p.before);
  await page.getByLabel("Before photo description").fill(`${p.caption}, before`);
  await page.getByLabel("After photo", { exact: true }).setInputFiles(p.after);
  await page.getByLabel("After photo description").fill(`${p.caption}, after`);
  await page.getByLabel("Caption (optional)").fill(p.caption);
  await page.getByRole("button", { name: "Add pair" }).click();
  await expect(page.getByRole("status")).toContainText("Pair added to the gallery.");
}
