import { test, expect, type Page } from "@playwright/test";
import { PW, seedUser, mailbox, linkFrom, signInUi, signOutUi } from "./hooks";
import { fixtureImage, signInAdmin, signInAs } from "./admin";

// Phase 3: TC-035 s1–s2, TC-036 s1, s3 and the garage part of s4, TC-063 s1–s2, UC-15 set-up.

async function openProfile(page: Page) {
  await page.goto("/account");
  await page.getByRole("link", { name: "Profile" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
}

test("TC-035 — profile changes are saved and shown again after sign-in", async ({ page, request }) => {
  const email = "cust03@example.test";
  await seedUser(request, email, "customer");
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await openProfile(page);
  // Step 1: edit with the test data and save.
  await page.getByLabel("Name").fill("Casey Test");
  await page.getByLabel("Phone").fill("+1 555 0103");
  await page.getByLabel("Default address for mobile service").fill("300 Demo Rd");
  await page.getByLabel("Email me about my bookings").check();
  await page.getByLabel("Text me about my bookings").uncheck();
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile saved." })).toBeVisible();
  // Step 2: sign out, sign in, open the profile; every value matches.
  await signOutUi(page);
  await signInUi(page, email, PW);
  await page.waitForURL(/\/account$/);
  await openProfile(page);
  await expect(page.getByLabel("Name")).toHaveValue("Casey Test");
  await expect(page.getByLabel("Phone")).toHaveValue("+1 555 0103");
  await expect(page.getByLabel("Default address for mobile service")).toHaveValue("300 Demo Rd");
  await expect(page.getByLabel("Email me about my bookings")).toBeChecked();
  await expect(page.getByLabel("Text me about my bookings")).not.toBeChecked();
  await expect(page.getByTestId("current-email")).toHaveText(email);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Profile");
  // Overview greets by the saved name.
  await page.goto("/account");
  await expect(page.getByText("Welcome, Casey Test.")).toBeVisible();
});

test("FR-C2 — a bad phone number is refused with a message and nothing is saved", async ({ page, request }) => {
  await signInAs(page, request, "customer");
  await openProfile(page);
  await page.getByLabel("Phone").fill("call me");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Fix the highlighted fields." })).toBeVisible();
  await expect(page.getByLabel("Phone")).toHaveAttribute("aria-invalid", "true");
  await page.reload();
  await expect(page.getByLabel("Phone")).toHaveValue("");
});

test("FR-C2 — email change takes effect only after the new address confirms", async ({ page, request }) => {
  const email = await signInAs(page, request, "customer");
  const next = `new-${email}`;
  await openProfile(page);
  await page.getByLabel("New email address").fill(next);
  await page.getByRole("button", { name: "Send confirmation link" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Check the new address" })).toBeVisible();
  await expect(page.getByTestId("current-email")).toHaveText(email);
  const [mail] = (await mailbox(request, next)).filter((m) => m.template === "change_email");
  await page.goto(linkFrom(mail.body, "/confirm-email"));
  await expect(page.getByRole("status")).toHaveText(/Your email address has been changed/);
  await openProfile(page);
  await expect(page.getByTestId("current-email")).toHaveText(next);
});

test("TC-036 — a customer adds, edits and removes a vehicle in the garage", async ({ page, request, browser }) => {
  await signInAs(page, request, "customer");
  await page.goto("/account");
  await page.getByRole("link", { name: "My garage" }).click();
  await expect(page.getByText("No vehicles yet.")).toBeVisible(); // precondition: empty garage
  // Step 1: add 2019 Ford F-150, black, truck, TEST123, truck.jpg.
  await page.getByLabel("Year").fill("2019");
  await page.getByLabel("Make").fill("Ford");
  await page.getByLabel("Model").fill("F-150");
  await page.getByLabel("Color").fill("black");
  await page.getByLabel("License plate").fill("TEST123");
  await page.getByLabel("Truck").check();
  await page.getByLabel("Photo (optional)").setInputFiles(await fixtureImage("truck.jpg", "#1d1d1f", 1200, 800));
  await page.getByRole("button", { name: "Add vehicle" }).click();
  await expect(page.getByRole("status")).toHaveText("Vehicle added.");
  const card = page.getByTestId("vehicle-TEST123");
  await expect(card.getByRole("heading")).toHaveText("2019 Ford F-150");
  await expect(card.getByTestId("color")).toHaveText("black");
  await expect(card.getByTestId("size")).toHaveText("Truck");
  await expect(card.getByTestId("plate")).toHaveText("TEST123");
  const img = card.getByRole("img", { name: "2019 Ford F-150" });
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  const photoUrl = (await img.getAttribute("src"))!;

  // The photo is private (A-22): anonymous 401, another customer 404, staff 403, public /media 404.
  expect((await request.get(photoUrl)).status()).toBe(401);
  for (const [role, status] of [["customer", 404], ["staff", 403]] as const) {
    const ctx = await browser.newContext();
    const other = await ctx.newPage();
    await signInAs(other, ctx.request, role);
    expect((await other.request.get(photoUrl)).status(), role).toBe(status);
    await ctx.close();
  }
  const vehicleId = photoUrl.split("/")[3];

  // Step 3: change the color to white and save.
  await card.getByRole("link", { name: "Edit 2019 Ford F-150" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Edit 2019 Ford F-150");
  await page.getByLabel("Color").fill("white");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Vehicle updated.");
  await expect(card.getByTestId("color")).toHaveText("white");
  await expect(card.getByTestId("plate")).toHaveText("TEST123");
  await expect(card.getByRole("img", { name: "2019 Ford F-150" })).toBeVisible();

  // Step 4 (garage part; the wizard part is Phase 4): remove the vehicle.
  await card.getByRole("link", { name: "Edit 2019 Ford F-150" }).click();
  await page.getByRole("button", { name: "Remove 2019 Ford F-150" }).click();
  await expect(page.getByRole("status")).toHaveText("Vehicle removed.");
  await expect(page.getByTestId("vehicle-TEST123")).toHaveCount(0);
  await expect(page.getByText("No vehicles yet.")).toBeVisible(); // clean-up: garage empty again
  expect((await page.request.get(photoUrl)).status()).toBe(404);
  expect((await page.goto(`/account/garage/${vehicleId}`))?.status()).toBe(404);
});

test("UC-06 — the garage refuses an invalid vehicle and keeps what was typed", async ({ page, request }) => {
  await signInAs(page, request, "customer");
  // NFR-3: no sideways scrolling on a phone.
  await page.setViewportSize({ width: 360, height: 800 });
  for (const p of ["/account/garage", "/account/profile"]) {
    await page.goto(p);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), p).toBeLessThanOrEqual(360);
  }
  await page.goto("/account/garage");
  await page.getByLabel("Year").fill("1890");
  await page.getByLabel("Make").fill("Ford");
  await page.getByRole("button", { name: "Add vehicle" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Fix the highlighted fields." })).toBeVisible();
  await expect(page.getByText(/Enter a year from 1950/)).toBeVisible();
  await expect(page.getByText("Choose the vehicle size.")).toBeVisible();
  await expect(page.getByLabel("Make")).toHaveValue("Ford");
  await page.goto("/account/garage");
  await expect(page.getByText("No vehicles yet.")).toBeVisible();
});

/** A Friday at least a week ahead, as YYYY-MM-DD ("day F" in TC-063). */
function upcomingFriday(): string {
  const d = new Date(Date.now() + 7 * 86_400_000);
  while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

test("TC-063 — admin creates a staff account with working hours and a day off; staff03 signs in to the job board", async ({ page, request, browser }) => {
  await signInAdmin(page, request);
  await page.goto("/admin/staff");
  await expect(page.getByTestId("member-staff03@example.test")).toHaveCount(0); // precondition
  // Step 1: create the account with the test data.
  await page.getByLabel("Name").fill("Staff Three");
  await page.getByLabel("Email").fill("staff03@example.test");
  await page.getByLabel("Role").selectOption("staff");
  await page.getByRole("button", { name: "Add team member" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Staff Three");
  await expect(page.getByRole("status").first()).toContainText("Account created");
  // Hours Mon–Fri 9:00–17:00.
  for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) {
    await page.getByLabel(`Works on ${day}`).check();
    await page.getByLabel(`${day} starts`).fill("09:00");
    await page.getByLabel(`${day} ends`).fill("17:00");
  }
  for (const day of ["Saturday", "Sunday"]) await page.getByLabel(`Works on ${day}`).uncheck();
  await page.getByRole("button", { name: "Save working hours" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Working hours saved." })).toBeVisible();
  // Day off F.
  const dayF = upcomingFriday();
  await page.getByLabel("Day off").fill(dayF);
  await page.getByRole("button", { name: "Add day off" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Day off added." })).toBeVisible();
  await expect(page.getByRole("list", { name: "Upcoming days off" }).getByRole("listitem")).toHaveCount(1);

  // Persisted: reload shows the saved hours and day off.
  await page.reload();
  await expect(page.getByLabel("Works on Monday")).toBeChecked();
  await expect(page.getByLabel("Friday ends")).toHaveValue("17:00");
  await expect(page.getByLabel("Works on Saturday")).not.toBeChecked();
  await expect(page.getByRole("list", { name: "Upcoming days off" })).toContainText(dayF.slice(0, 4));

  // Listed with role Staff.
  await page.goto("/admin/staff");
  const row = page.getByTestId("member-staff03@example.test");
  await expect(row.getByRole("cell").nth(1)).toContainText("Staff");
  await expect(row).toContainText("Mon 9:00–17:00, Tue 9:00–17:00, Wed 9:00–17:00, Thu 9:00–17:00, Fri 9:00–17:00");

  // Step 2: staff03 chooses a password from the emailed link and signs in; the job board opens.
  const [invite] = (await mailbox(request, "staff03@example.test")).filter((m) => m.template === "staff_invite");
  const ctx = await browser.newContext();
  const staff = await ctx.newPage();
  await staff.goto(linkFrom(invite.body, "/set-password"));
  await staff.getByLabel("New password").fill(PW);
  await staff.getByRole("button", { name: /password/i }).click();
  await expect(staff.getByRole("status")).toContainText("Your password has been changed");
  await signInUi(staff, "staff03@example.test", PW);
  await staff.waitForURL(/\/admin\/jobs$/);
  await expect(staff.getByRole("heading", { level: 1 })).toHaveText("My jobs");
  // Staff never see other staff members' data (access rule).
  expect((await staff.goto("/admin/staff"))?.status()).toBe(403);

  // Clean-up: remove staff03; their session ends.
  await page.getByRole("link", { name: "Manage Staff Three" }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove Staff Three" }).click();
  await expect(page.getByRole("status")).toHaveText("Team member removed.");
  await expect(page.getByTestId("member-staff03@example.test")).toHaveCount(0);
  await staff.goto("/admin/jobs");
  await expect(staff).toHaveURL(/\/sign-in/);
  await ctx.close();
});

test("TC-063 — a duplicate email is refused when adding a team member", async ({ page, request }) => {
  await seedUser(request, "dupe-staff@example.test", "customer");
  await signInAdmin(page, request);
  await page.goto("/admin/staff");
  await page.getByLabel("Name").fill("Dupe");
  await page.getByLabel("Email").fill("dupe-staff@example.test");
  await page.getByRole("button", { name: "Add team member" }).click();
  await expect(page.getByText("An account with this email already exists.")).toBeVisible();
});

test("UC-15 — availability rules, business hours and closed dates are saved and reload", async ({ page, request }) => {
  await signInAdmin(page, request);
  await page.goto("/admin/availability");
  // Business hours (A-17): Saturday 9:00–14:00 is saved here and still shown after a reload.
  await page.getByLabel("Saturday closed").uncheck();
  await page.getByLabel("Saturday opens").fill("09:00");
  await page.getByLabel("Saturday closes").fill("14:00");
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Hours saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Saturday closed")).not.toBeChecked();
  await expect(page.getByLabel("Saturday closes")).toHaveValue("14:00");
  await page.getByLabel("Slots per hour").fill("2");
  await page.getByLabel("Buffer between jobs (minutes)").fill("15");
  await page.getByLabel("Booking window (days ahead)").fill("45");
  await page.getByRole("button", { name: "Save booking rules" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Booking rules saved." })).toBeVisible();
  const y = new Date().getUTCFullYear() + 1;
  await page.getByLabel("Closed date", { exact: true }).fill(`${y}-12-25`);
  await page.getByLabel("Note (optional)").fill("Christmas");
  await page.getByRole("button", { name: "Add closed date" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Closed date added." })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Slots per hour")).toHaveValue("2");
  await expect(page.getByLabel("Buffer between jobs (minutes)")).toHaveValue("15");
  await expect(page.getByLabel("Booking window (days ahead)")).toHaveValue("45");
  await expect(page.getByRole("list", { name: "Upcoming closed dates" })).toContainText(`25 Dec ${y}`);
  await expect(page.getByRole("list", { name: "Upcoming closed dates" })).toContainText("Christmas");
  // Out-of-range values are refused.
  await page.getByLabel("Buffer between jobs (minutes)").fill("7");
  await page.getByRole("button", { name: "Save booking rules" }).click();
  await expect(page.getByText("Buffer must be 0 to 240 minutes, in steps of 5.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Buffer between jobs (minutes)")).toHaveValue("15");
  // Put the defaults back (TC-019's set-up) and remove the closed date.
  await page.getByLabel("Slots per hour").fill("1");
  await page.getByLabel("Buffer between jobs (minutes)").fill("30");
  await page.getByLabel("Booking window (days ahead)").fill("30");
  await page.getByRole("button", { name: "Save booking rules" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Booking rules saved." })).toBeVisible();
  await page.getByRole("button", { name: `Remove closed date` }).click();
  await expect(page.getByText("No closed dates coming up.")).toBeVisible();
});
