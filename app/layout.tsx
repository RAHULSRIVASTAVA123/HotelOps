import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { cookies } from "next/headers";

import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: {
    default: "HostelOps — hostel and PG operations",
    template: "%s · HostelOps",
  },
  description:
    "Occupancy, billing, maintenance and resident records for hostels, PGs and campus accommodation.",
  applicationName: "HostelOps",
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f6f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0e14" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Rendering the stored theme on the server avoids the flash of the wrong
  // palette that a client-side toggle alone would cause.
  const theme = (await cookies()).get("hostelops_theme")?.value;
  const dataTheme = theme === "dark" || theme === "light" ? theme : undefined;

  return (
    <html lang="en-IN" data-theme={dataTheme} suppressHydrationWarning>
      <body className={`${inter.variable} antialiased`}>
        <a
          href="#main"
          className="sr-only-focusable absolute left-4 top-4 z-50 rounded-md bg-brand px-3 py-2 text-sm font-medium text-white"
        >
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
