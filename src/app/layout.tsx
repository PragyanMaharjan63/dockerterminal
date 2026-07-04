import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Build, test, and run securely",
  description:
    "A simple landing page with a real embedded Ubuntu terminal, backed by Docker.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-bg text-slate-100 antialiased">{children}</body>
    </html>
  );
}
