import type { Metadata } from "next";
import { LandingPage } from "@/components/LandingPage";

export const metadata: Metadata = {
  title: "ExamForge — One Syllabus. Two Smarter Possibilities.",
  description:
    "ExamForge brings AI examination paper generation and AI-powered study planning together in one unified teacher workspace.",
};

export default function HomePage() {
  return <LandingPage />;
}
