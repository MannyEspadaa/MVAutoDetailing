import type { SessionUser } from "./session";

export type Role = SessionUser["role"];

/**
 * Server-side access policy (NFR-7, access rule in "Actors and roles").
 * Every page and server action outside the public site names its area here,
 * and the check runs on the server before any data is read.
 * Later phases add areas and the admin-grantable permissions of decision D-09.
 */
export const AREAS = {
  customerDashboard: ["customer"],
  adminDashboard: ["staff", "admin"],
  adminOverview: ["admin"],
  staffJobBoard: ["staff", "admin"],
  devMailbox: ["admin"],
  // Phase 2. Admin only: the access rule says staff never see pricing settings (ACCESS-2, TC-073).
  // Per-staff grants (D-09) arrive in Phase 8.
  manageCatalog: ["admin"],
  manageContent: ["admin"],
  businessSettings: ["admin"],
  // Phase 3 (UC-15, UC-16). Admin only; staff management covers other staff members' data,
  // which the access rule keeps from staff.
  manageStaff: ["admin"],
  availability: ["admin"],
  // Phase 4. The booking list shows customers' contact details and money, so admin only until
  // the per-staff grants of D-09 (Phase 8). Staff see their own jobs on the job board (Phase 5).
  manageBookings: ["admin"],
  // Phase 5: customer records (FR-A8) and the audit log (FR-A15) are admin only.
  customerRecords: ["admin"],
  auditLog: ["admin"],
  // Phase 6 (D-02, TC-066): staff may record a balance payment on a job assigned to them; the
  // ownership check is in recordPayment. Refunds stay with manageBookings (admin).
  recordPayment: ["staff", "admin"],
  // Phase 7: review moderation (FR-A11) and message templates (FR-A14) are admin only. The staff
  // job board keeps staffJobBoard; whose job it is is checked in jobwork.loadJob (ACCESS-3).
  moderateReviews: ["admin"],
  messageTemplates: ["admin"],
  // Phase 8. Reports (UC-19, ACCESS-1), discount codes (FR-A13) and enquiries (D-14) are admin
  // only unless granted (D-09; reports can be). Manual refunds stay admin only even when a staff
  // member is granted bookings (A-74).
  reports: ["admin"],
  managePromotions: ["admin"],
  enquiries: ["admin"],
  refunds: ["admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Area = keyof typeof AREAS;

/**
 * D-09: what the admin can grant a staff member, and the areas each grant opens. Business
 * settings, staff management, customer records, content, the audit log and refunds are never
 * grantable. "allJobs" opens no extra area: it widens the job board (jobwork.loadJob, listJobs).
 */
export const GRANTS = {
  reports: { label: "View reports", areas: ["reports"] },
  catalog: { label: "Manage services and pricing", areas: ["manageCatalog"] },
  allJobs: { label: "View all jobs", areas: [] },
  bookings: { label: "Manage bookings", areas: ["manageBookings"] },
} as const satisfies Record<string, { label: string; areas: readonly Area[] }>;

export type Grant = keyof typeof GRANTS;
export const GRANT_KEYS = Object.keys(GRANTS) as Grant[];

export function isGrant(s: string): s is Grant {
  return (GRANT_KEYS as string[]).includes(s);
}

/** True if this staff member holds the grant. Admins hold everything; customers nothing. */
export function hasGrant(user: { role: Role; permissions?: readonly string[] } | null, grant: Grant): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return user.role === "staff" && (user.permissions ?? []).includes(grant);
}

export function canAccess(user: SessionUser | null, area: Area): boolean {
  if (!user) return false;
  if ((AREAS[area] as readonly Role[]).includes(user.role)) return true;
  if (user.role !== "staff") return false;
  return GRANT_KEYS.some((g) => (user.permissions ?? []).includes(g) && (GRANTS[g].areas as readonly Area[]).includes(area));
}

export class AccessError extends Error {
  constructor(public readonly kind: "unauthenticated" | "forbidden") {
    super(kind === "unauthenticated" ? "Sign-in required" : "Access refused");
  }
}

export function assertAccess(user: SessionUser | null, area: Area): asserts user is SessionUser {
  if (!user) throw new AccessError("unauthenticated");
  if (!canAccess(user, area)) throw new AccessError("forbidden");
}

/** Where each role lands after sign-in (TC-011). */
export function homeFor(role: Role): string {
  switch (role) {
    case "customer":
      return "/account";
    case "staff":
      return "/admin/jobs";
    case "admin":
      return "/admin";
  }
}
