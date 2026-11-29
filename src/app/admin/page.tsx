import type { Metadata } from "next";
import { AdminApp } from "@/components/admin-app";

export const metadata: Metadata = {
  title: "Tablestand admin",
  robots: { index: false, follow: false }, // never in search results
};

/** The admin console: create owners, reset PINs, turn accounts off. Sign-in is email + password + 2FA code. */
export default function AdminPage() {
  return <AdminApp />;
}
