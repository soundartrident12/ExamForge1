import { GraduationCap } from "lucide-react";

export function BrandLogo({
  size = "nav",
}: {
  size?: "nav" | "sidebar" | "login";
}) {
  const dimensions = {
    nav: "h-9 w-9 rounded-lg",
    sidebar: "h-8 w-8 rounded-lg",
    login: "h-11 w-11 rounded-xl",
  }[size];

  return (
    <span
      className={`brand-logo inline-grid shrink-0 place-items-center bg-foreground text-background ${dimensions}`}
      aria-label="ExamForge logo"
    >
      <GraduationCap className={size === "login" ? "size-6" : "size-5"} />
    </span>
  );
}
