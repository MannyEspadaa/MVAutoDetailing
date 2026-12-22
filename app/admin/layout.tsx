import { guardLayout } from "@/server/web";
import { DashShell } from "@/components/DashShell";
import type { NavItem } from "@/components/DashNav";
import { devMailboxEnabled } from "@/lib/notify/outbox";
import { paymentProvider } from "@/server/payments";
import { canAccess, hasGrant, type Area } from "@/lib/auth/policy";
import { getDb } from "@/db";
import { getSettings } from "@/lib/settings";
import { Geist, Space_Grotesk, Space_Mono } from "next/font/google";

// The dashboard's faces, from the owner's reference: Space Grotesk headings, Geist text, Space Mono figures.
const grotesk = Space_Grotesk({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-grotesk" });
const geist = Geist({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-geist" });
const spaceMono = Space_Mono({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-spacemono" });

export const dynamic = "force-dynamic";

// Every link names the area its page checks, so the menu shows exactly what the person may open:
// all of it for an admin; for staff, their jobs plus whatever the admin has granted (D-09).
const LINKS: { href: string; label: string; area: Area }[] = [
  { href: "/admin", label: "Overview", area: "adminOverview" },
  { href: "/admin/calendar", label: "Calendar", area: "manageBookings" },
  { href: "/admin/bookings", label: "Bookings", area: "manageBookings" },
  { href: "/admin/customers", label: "Customers", area: "customerRecords" },
  { href: "/admin/enquiries", label: "Enquiries", area: "enquiries" },
  { href: "/admin/jobs", label: "Job board", area: "staffJobBoard" },
  { href: "/admin/reports", label: "Reports", area: "reports" },
  { href: "/admin/services", label: "Services", area: "manageCatalog" },
  { href: "/admin/add-ons", label: "Add-ons", area: "manageCatalog" },
  { href: "/admin/promotions", label: "Discount codes", area: "managePromotions" },
  { href: "/admin/content", label: "Site content", area: "manageContent" },
  { href: "/admin/gallery", label: "Gallery", area: "manageContent" },
  { href: "/admin/reviews", label: "Reviews", area: "moderateReviews" },
  { href: "/admin/templates", label: "Message templates", area: "messageTemplates" },
  { href: "/admin/staff", label: "Staff", area: "manageStaff" },
  { href: "/admin/availability", label: "Availability", area: "availability" },
  { href: "/admin/settings", label: "Business settings", area: "businessSettings" },
  { href: "/admin/audit", label: "Audit log", area: "auditLog" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await guardLayout("adminDashboard");
  if (!user) return <>{children}</>; // the page redirects to sign-in
  const items: NavItem[] = LINKS.filter((l) => canAccess(user, l.area)).map((l) =>
    l.href === "/admin/jobs" && !hasGrant(user, "allJobs") ? { href: l.href, label: "My jobs" } : { href: l.href, label: l.label },
  );
  if (user.role === "admin") {
    if (devMailboxEnabled()) items.push({ href: "/admin/mailbox", label: "Mailbox (dev)" });
    if (paymentProvider()?.name === "fake") items.push({ href: "/admin/provider", label: "Payments (dev)" });
  }
  const { businessName } = await getSettings(await getDb(), ["businessName"]);
  return (
    <DashShell title={user.role === "admin" ? "Admin" : "Staff"} userLabel={user.email} items={items} brand={{ businessName, fontClass: `${grotesk.variable} ${geist.variable} ${spaceMono.variable}` }}>
      {children}
    </DashShell>
  );
}
