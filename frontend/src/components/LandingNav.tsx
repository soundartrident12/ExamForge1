"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  BookOpen,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Sparkles,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type MouseEvent } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { useAuth } from "@/components/AuthProvider";

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

type SectionId = "home" | "features" | "about";

const LINKS: Array<{
  label: string;
  href: string;
  section: SectionId | null;
  icon: LucideIcon;
}> = [
  { label: "Home", href: "/", section: "home", icon: Home },
  { label: "Features", href: "#features", section: "features", icon: Sparkles },
  { label: "About", href: "#about", section: "about", icon: BookOpen },
];

const AUTH_LINKS: Array<{
  label: string;
  href: string;
  icon: LucideIcon;
}> = [
  { label: "My Workspace", href: "/workspace", icon: LayoutDashboard },
  { label: "Teacher Profile", href: "/profile", icon: UserRound },
];

const PRIMARY_ACTION =
  "inline-flex items-center justify-center gap-2 rounded-full bg-[#171717] px-5 py-2.5 text-sm font-semibold text-[#ffffff] shadow-[0_14px_32px_-16px_rgba(163,61,28,.9)] transition hover:bg-[#0a0a0a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fafafa]";

const GHOST_ACTION =
  "inline-flex items-center justify-center gap-2 rounded-full border border-[#d4d4d4] bg-[#ffffff]/70 px-4 py-2.5 text-sm font-semibold text-[#262626] transition hover:border-[#171717]/35 hover:bg-[#ffffff] hover:text-[#0a0a0a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fafafa]";

function NavActions({ mobile = false }: { mobile?: boolean }) {
  const { teacher, loading, signOut } = useAuth();
  const router = useRouter();
  const layout = mobile ? "w-full" : "";

  if (loading) {
    return (
      <div
        className={`h-10 animate-pulse rounded-full bg-[#e5e5e5] ${mobile ? "w-full" : "w-36"}`}
        aria-hidden
      />
    );
  }

  if (teacher) {
    const handleSignOut = async () => {
      await signOut();
      router.replace("/");
    };

    return (
      <>
        {AUTH_LINKS.map((link) => (
          <Link
            key={link.label}
            href={link.href}
            className={`${GHOST_ACTION} ${layout}`}
          >
            <link.icon className="h-4 w-4" />
            {link.label}
          </Link>
        ))}
        <button
          type="button"
          className={`${PRIMARY_ACTION} ${layout}`}
          onClick={handleSignOut}
        >
          <LogOut className="h-4 w-4" />
          Logout
        </button>
      </>
    );
  }

  return (
    <Link href="/login" className={`${PRIMARY_ACTION} ${layout}`}>
      <UserRound className="h-4 w-4" />
      Login
    </Link>
  );
}

export function LandingNav() {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();
  const [scrolled, setScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId>("home");
  const [open, setOpen] = useState(false);
  const [pendingSection, setPendingSection] = useState<string | null>(null);

  useEffect(() => {
    const update = () => {
      setScrolled(window.scrollY > 16);

      const probe = window.innerHeight * 0.36;
      let current: SectionId = "home";

      for (const id of ["features", "about"] as const) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= probe) {
          current = id;
        }
      }

      setActiveSection(current);
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const scrollToTarget = (sectionId: string) => {
    if (sectionId === "top") {
      window.scrollTo({
        top: 0,
        behavior: reduceMotion ? "auto" : "smooth",
      });
      return;
    }

    const target = document.getElementById(sectionId);
    target?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  };

  const goHome = () => {
    if (pathname !== "/") {
      setOpen(false);
      return;
    }

    if (window.location.hash) {
      window.history.pushState(null, "", window.location.pathname);
    }

    if (open) {
      setPendingSection("top");
      setOpen(false);
      return;
    }

    scrollToTarget("top");
  };

  const scrollToSection = (
    event: MouseEvent<HTMLAnchorElement>,
    sectionId: string,
  ) => {
    event.preventDefault();

    const hash = `#${sectionId}`;
    if (window.location.hash !== hash) {
      window.history.pushState(null, "", hash);
    }

    if (open) {
      setPendingSection(sectionId);
      setOpen(false);
      return;
    }

    scrollToTarget(sectionId);
  };

  const handleMenuExitComplete = () => {
    if (!pendingSection) return;
    const sectionId = pendingSection;
    setPendingSection(null);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => scrollToTarget(sectionId));
    });
  };

  const isActive = (link: (typeof LINKS)[number]) =>
    link.section !== null && activeSection === link.section;

  const activeProps = (active: boolean, section: SectionId | null) =>
    active
      ? { "data-active": "true", "aria-current": section === "home" ? ("page" as const) : ("location" as const) }
      : { "data-active": "false" };

  return (
    <motion.header
      initial={reduceMotion ? false : { y: -18, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.45, ease: EASE }}
      className={`sticky top-0 z-50 border-b transition-[background-color,border-color,box-shadow] duration-300 ${
        scrolled
          ? "border-[#e5e5e5] bg-[#fafafa]/95 shadow-[0_20px_50px_-38px_rgba(86,55,36,.55)] backdrop-blur-xl"
          : "border-transparent bg-[#fafafa]/70 backdrop-blur-md"
      }`}
    >
      <div className="mx-auto flex h-[76px] w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          onClick={goHome}
          className="group flex min-w-0 items-center gap-3 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fafafa]"
          aria-label="ExamForge home"
        >
          <BrandLogo />
          <span className="min-w-0">
            <span className="font-serif block truncate text-[1.15rem] font-black leading-tight tracking-[-0.04em] text-[#0a0a0a]">
              ExamForge
            </span>
            <span className="block truncate text-[9px] font-bold uppercase tracking-[0.2em] text-[#737373]">
              AI academic workspace
            </span>
          </span>
        </Link>

        <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
          {LINKS.map((link) => {
            const active = isActive(link);
            const className =
              "landing-nav-link rounded-full px-3.5 py-2 text-sm font-semibold text-[#525252] transition hover:text-[#0a0a0a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fafafa]";

            if (link.href.startsWith("#")) {
              return (
                <a
                  key={link.label}
                  href={link.href}
                  className={className}
                  onClick={(event) => scrollToSection(event, link.href.slice(1))}
                  {...activeProps(active, link.section)}
                >
                  {link.label}
                </a>
              );
            }

            return (
              <Link
                key={link.label}
                href={link.href}
                className={className}
                onClick={link.href === "/" ? goHome : () => setOpen(false)}
                {...activeProps(active, link.section)}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          <NavActions />
        </div>

        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="landing-mobile-menu"
          aria-label={open ? "Close navigation menu" : "Open navigation menu"}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#d4d4d4] bg-[#ffffff]/75 text-[#262626] transition hover:border-[#171717]/35 hover:text-[#171717] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fafafa] lg:hidden"
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      <AnimatePresence initial={false} onExitComplete={handleMenuExitComplete}>
        {open ? (
          <motion.div
            id="landing-mobile-menu"
            key="landing-mobile-menu"
            initial={reduceMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: EASE }}
            className="absolute inset-x-0 top-full overflow-hidden border-t border-[#e5e5e5] bg-[#fafafa]/95 shadow-[0_30px_60px_-35px_rgba(86,55,36,.45)] backdrop-blur-xl lg:hidden"
          >
            <nav aria-label="Mobile navigation" className="mx-auto flex w-full max-w-7xl flex-col gap-1 px-4 py-4 sm:px-6">
              {LINKS.map((link) => {
                const Icon = link.icon;
                const active = isActive(link);
                const className = `flex items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold transition ${
                  active
                    ? "bg-[#f5f5f5] text-[#171717]"
                    : "text-[#262626] hover:bg-[#f5f5f5]"
                }`;

                if (link.href.startsWith("#")) {
                  return (
                    <a
                      key={link.label}
                      href={link.href}
                      className={className}
                      onClick={(event) => scrollToSection(event, link.href.slice(1))}
                    >
                      <Icon className="h-4 w-4" />
                      {link.label}
                    </a>
                  );
                }

                return (
                  <Link
                    key={link.label}
                    href={link.href}
                    className={className}
                    onClick={link.href === "/" ? goHome : () => setOpen(false)}
                  >
                    <Icon className="h-4 w-4" />
                    {link.label}
                  </Link>
                );
              })}

              <div className="mt-3 grid gap-2 border-t border-[#e5e5e5] pt-4">
                <NavActions mobile />
              </div>
            </nav>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.header>
  );
}