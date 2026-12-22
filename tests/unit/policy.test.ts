import { describe, it, expect } from "vitest";
import { AREAS, canAccess, assertAccess, AccessError, GRANT_KEYS, hasGrant, type Area, type Role } from "@/lib/auth/policy";

// PT-01 (proposed): every protected area refuses the roles it doesn't list, and anonymous users.
// Expected matrix written out by hand from the access rule, not derived from AREAS.
const EXPECTED: Record<Area, Role[]> = {
  customerDashboard: ["customer"],
  adminDashboard: ["staff", "admin"],
  adminOverview: ["admin"],
  staffJobBoard: ["staff", "admin"],
  devMailbox: ["admin"],
  // ACCESS-2 / TC-073: staff never see pricing or business settings unless granted (grants: P8).
  manageCatalog: ["admin"],
  manageContent: ["admin"],
  businessSettings: ["admin"],
  // UC-15 / UC-16, and "a staff account never sees … other staff members' data".
  manageStaff: ["admin"],
  availability: ["admin"],
  manageBookings: ["admin"],
  customerRecords: ["admin"],
  auditLog: ["admin"],
  recordPayment: ["staff", "admin"],
  moderateReviews: ["admin"],
  messageTemplates: ["admin"],
  // Phase 8: ACCESS-1 (reports), FR-A13, D-14; refunds stay admin even with a bookings grant (A-74).
  reports: ["admin"],
  managePromotions: ["admin"],
  enquiries: ["admin"],
  refunds: ["admin"],
};

// D-09: the areas each grant opens to a staff member, written out by hand.
const GRANTED: Record<string, Area[]> = {
  reports: ["reports"],
  catalog: ["manageCatalog"],
  allJobs: [],
  bookings: ["manageBookings"],
};

describe("PT-01 — access policy matrix (NFR-7)", () => {
  it("covers every area defined in the policy", () => {
    expect(Object.keys(AREAS).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  for (const area of Object.keys(EXPECTED) as Area[]) {
    for (const role of ["customer", "staff", "admin"] as Role[]) {
      const allowed = EXPECTED[area].includes(role);
      it(`${role} ${allowed ? "may" : "may not"} open ${area}`, () => {
        const user = { id: "u", email: "x@example.test", name: null, role };
        expect(canAccess(user, area)).toBe(allowed);
        if (allowed) expect(() => assertAccess(user, area)).not.toThrow();
        else expect(() => assertAccess(user, area)).toThrow(AccessError);
      });
    }
    it(`anonymous may not open ${area}`, () => {
      expect(canAccess(null, area)).toBe(false);
      expect(() => assertAccess(null, area)).toThrow(AccessError);
    });
  }
});

describe("D-09 / ACCESS-4 — what each staff grant opens", () => {
  it("the grants are exactly reports, catalog, allJobs and bookings", () => {
    expect([...GRANT_KEYS].sort()).toEqual(Object.keys(GRANTED).sort());
  });
  for (const grant of Object.keys(GRANTED)) {
    it(`a staff member granted ${grant} opens ${GRANTED[grant].join(", ") || "no extra area"} and nothing else`, () => {
      const staff = { id: "s", email: "s@example.test", name: null, role: "staff" as Role, permissions: [grant] };
      for (const area of Object.keys(EXPECTED) as Area[]) {
        expect([area, canAccess(staff, area)]).toEqual([area, EXPECTED[area].includes("staff") || GRANTED[grant].includes(area)]);
      }
      expect(hasGrant(staff, grant as never)).toBe(true);
    });
  }
  it("business settings, staff management, customer records and refunds can't be granted", () => {
    const all = { id: "s", email: "s@example.test", name: null, role: "staff" as Role, permissions: [...GRANT_KEYS] };
    for (const area of ["businessSettings", "manageStaff", "customerRecords", "refunds", "auditLog", "manageContent", "adminOverview"] as Area[]) expect([area, canAccess(all, area)]).toEqual([area, false]);
  });
  it("grants on a customer or an unknown grant name open nothing", () => {
    const cust = { id: "c", email: "c@example.test", name: null, role: "customer" as Role, permissions: [...GRANT_KEYS] };
    expect(canAccess(cust, "reports")).toBe(false);
    const odd = { id: "s", email: "s@example.test", name: null, role: "staff" as Role, permissions: ["businessSettings", "admin"] };
    expect(canAccess(odd, "businessSettings")).toBe(false);
  });
});
