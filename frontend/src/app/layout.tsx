import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import { AuthProvider } from "@/components/AuthProvider";
import { SyllabusUploadProvider } from "@/components/syllabus/SyllabusUploadProvider";
import { ToastProvider } from "@/components/ToastProvider";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

export const metadata = {
  title: "ExamForge — AI Exam & Study Platform",
  description:

    "Generate question papers and build study plans from one shared syllabus in a private teacher workspace.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} h-full`}>
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground antialiased">
        <ToastProvider>
          <AuthProvider>
            <SyllabusUploadProvider>{children}</SyllabusUploadProvider>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
