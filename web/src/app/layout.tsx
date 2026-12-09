import type { Metadata } from "next";
import "./globals.css";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "Socratic Studio",
  description:
    "Reading studio, live Markdown notes, and Knowledge Graph workspace.",
  manifest: "/manifest.json",
  icons: {
    icon: "/icon.svg",
    shortcut: "/icon.svg",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased selection:bg-[#EFF6FF] selection:text-[#1E3A5F]">
        <Navbar />
        <main>{children}</main>
      </body>
    </html>
  );
}
