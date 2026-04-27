import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { Loader2 } from "lucide-react";
import "./globals.css";
import { QueryProvider } from "@/lib/query-provider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Scheduling Module",
  description: "Construction scheduling module",
};

/**
 * Lightweight fallback used while a route segment suspends.
 * Matches the dark scheduler shell so there's no light-flash transition.
 */
function RootFallback() {
  return (
    <div className="flex min-h-screen flex-1 flex-col items-center justify-center gap-3 bg-[var(--bg-editor,#1E1E22)]">
      <Loader2
        className="h-6 w-6 animate-spin"
        style={{ color: "var(--brand-teal,#2DBDB6)" }}
      />
    </div>
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <QueryProvider>
          {/* Required by Next.js 16+: any client component that uses
              `useSearchParams()` (and several related hooks) must sit
              under a Suspense boundary or the production build fails. */}
          <Suspense fallback={<RootFallback />}>{children}</Suspense>
        </QueryProvider>
      </body>
    </html>
  );
}