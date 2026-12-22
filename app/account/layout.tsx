import { guardLayout } from "@/server/web";
import { DashShell } from "@/components/DashShell";

export const dynamic = "force-dynamic";

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const user = await guardLayout("customerDashboard");
  if (!user) return <>{children}</>; // the page redirects to sign-in
  return (
    <DashShell title="My account" userLabel={user.email} items={[
        { href: "/account", label: "Overview" },
        { href: "/account/appointments", label: "Appointments" },
        { href: "/account/profile", label: "Profile" },
        { href: "/account/garage", label: "My garage" },
        { href: "/account/notifications", label: "Notifications" },
      ]}>
      {children}
    </DashShell>
  );
}
