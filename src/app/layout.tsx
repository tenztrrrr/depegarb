import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { DeskProvider } from "@/lib/store";
import "./globals.css";

export const metadata: Metadata = {
  title: "Depeg Arb Desk",
  description: "Read-only dashboard for depegs between pegged or wrapped assets and their fair value.",
};

export const viewport: Viewport = { themeColor: "#0a0c0f", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-AU">
      <body>
        <DeskProvider>
          <AppShell>{children}</AppShell>
        </DeskProvider>
      </body>
    </html>
  );
}
