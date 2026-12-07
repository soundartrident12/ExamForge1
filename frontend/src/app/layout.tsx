import { GraduationCap, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ToastProvider";
import "./globals.css";

export const metadata = {
  title: "ExamForge — AI Question Paper Generator",
  description:
    "Turn a Units 1–5 syllabus PDF into a formatted 90-mark question paper and answer key.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className="h-full">
      <body className="flex min-h-full flex-col bg-[var(--paper)] text-[var(--ink)] antialiased">
        <ToastProvider>
          <header className="no-print border-b border-stone-200/80 bg-[var(--paper)]/90 backdrop-blur">
            <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
              <Link href="/" className="group flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-stone-900 text-amber-50 shadow-sm transition group-hover:-rotate-3">
                  <GraduationCap className="h-5 w-5" aria-hidden />
                </span>
                <span>
                  <span className="block font-serif text-lg font-bold leading-tight tracking-tight">
                    ExamForge
                  </span>
                  <span className="block text-[11px] font-medium uppercase tracking-[0.18em] text-stone-500">
                    Examination Cell
                  </span>
                </span>
              </Link>
              <div className="hidden items-center gap-2 rounded-full border border-stone-200 bg-white/70 px-3 py-1.5 text-xs font-medium text-stone-600 sm:flex">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                Faculty-reviewed AI drafts
              </div>
            </div>
          </header>
          <main className="flex-1">{children}</main>
          <footer className="no-print border-t border-stone-200/80 px-4 py-6 text-center text-xs text-stone-500">
            ExamForge generates a draft question paper and answer key. Always review
            AI-generated academic content before distribution.
          </footer>
        </ToastProvider>
      </body>
    </html>
  );
}
