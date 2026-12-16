"use client";

import {
  BookOpen,
  Brain,
  CalendarClock,
  CalendarDays,
  Compass,
  FilePlus2,
  Files,
  GraduationCap,
  Layers,
  LayoutDashboard,
  ListChecks,
  LockKeyhole,
  Menu,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Timer,
  TrendingUp,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { HeaderAuth } from "@/components/HeaderAuth";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
};

type NavGroup = {
  label: string;
  items: NavItem[];
};

const EXAM_NAV: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { href: "/dashboard/create", label: "Create paper", icon: FilePlus2 },
      { href: "/papers", label: "Question papers", icon: Files },
      { href: "/syllabus", label: "Syllabus library", icon: BookOpen },
      { href: "/patterns", label: "Paper patterns", icon: SlidersHorizontal },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/profile", label: "Profile", icon: UserRound },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const STUDY_NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/workspace", label: "AI workspace", icon: Sparkles },
      { href: "/study", label: "Study overview", icon: GraduationCap, exact: true },
    ],
  },
  {
    label: "Plan",
    items: [
      { href: "/study/planner", label: "Study planner", icon: CalendarDays },
      { href: "/study/time-allocation", label: "Time allocation", icon: Timer },
      { href: "/study/schedule", label: "Schedule", icon: CalendarClock },
      { href: "/study/revision", label: "Revision", icon: RefreshCw },
    ],
  },
  {
    label: "Learn",
    items: [
      { href: "/study/mind-maps", label: "Mind maps", icon: Brain },
      { href: "/study/notes", label: "AI notes", icon: NotebookPen },
      { href: "/study/flashcards", label: "Flashcards", icon: Layers },
      { href: "/study/quizzes", label: "Practice quiz", icon: ListChecks },
    ],
  },
  {
    label: "Track",
    items: [
      { href: "/study/progress", label: "Progress", icon: TrendingUp },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/profile", label: "Profile", icon: UserRound },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

function isActivePath(pathname: string, item: NavItem): boolean {
  return item.exact
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function WorkspaceSwitch({
  isStudy,
  collapsed = false,
}: {
  isStudy: boolean;
  collapsed?: boolean;
}) {
  return (
    <div
      className={cn(
        "grid rounded-lg border border-border bg-muted/60 p-1",
        collapsed ? "grid-cols-1 gap-1" : "grid-cols-2 gap-1",
      )}
    >
      <Link
        href="/dashboard"
        title="Exam workspace"
        className={cn(
          "flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition",
          isStudy
            ? "text-muted-foreground hover:bg-white hover:text-foreground"
            : "bg-white text-foreground shadow-sm",
        )}
      >
        <Compass className="size-3.5" />
        {collapsed ? null : "Exam"}
      </Link>
      <Link
        href="/study"
        title="Study workspace"
        className={cn(
          "flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition",
          isStudy
            ? "bg-white text-foreground shadow-sm"
            : "text-muted-foreground hover:bg-white hover:text-foreground",
        )}
      >
        <GraduationCap className="size-3.5" />
        {collapsed ? null : "Study"}
      </Link>
    </div>
  );
}

function SidebarNav({
  groups,
  pathname,
  collapsed = false,
  onNavigate,
}: {
  groups: NavGroup[];
  pathname: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <nav
      className="flex-1 overflow-y-auto overscroll-contain px-2 pb-4"
      aria-label="Workspace navigation"
    >
      {groups.map((group) => (
        <div key={group.label} className="mb-2.5">
          {collapsed ? (
            <div className="mx-2 my-1.5 h-px bg-border" aria-hidden="true" />
          ) : (
            <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              {group.label}
            </p>
          )}
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const active = isActivePath(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  title={collapsed ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors",
                    collapsed ? "justify-center px-0" : "",
                    active
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <item.icon className="size-4 shrink-0" />
                  {collapsed ? <span className="sr-only">{item.label}</span> : item.label}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

function SidebarBrand({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <Link
      href="/"
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
        collapsed ? "justify-center" : "",
      )}
      aria-label="ExamForge home"
    >
      <BrandLogo size="sidebar" />
      {collapsed ? null : (
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold leading-tight tracking-tight text-foreground">
            ExamForge
          </span>
          <span className="block truncate text-[10px] font-medium uppercase tracking-[0.13em] text-muted-foreground">
            Academic workspace
          </span>
        </span>
      )}
    </Link>
  );
}

export function DashboardShell({
  children,
  title,
  description,
  actions,
  flush = false,
}: {
  children: ReactNode;
  title?: string;
  description?: string;
  actions?: ReactNode;
  /** Remove the centered content frame so a full-height workspace can fill the viewport. */
  flush?: boolean;
}) {
  const pathname = usePathname();
  const isStudy =
    pathname.startsWith("/study") || pathname.startsWith("/workspace");
  const groups = isStudy ? STUDY_NAV : EXAM_NAV;
  const allItems = groups.flatMap((group) => group.items);
  const currentItem = allItems.find((item) => isActivePath(pathname, item));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="min-h-screen bg-background">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 hidden border-r border-border bg-white transition-[width] duration-200 lg:flex lg:flex-col",
          collapsed ? "w-[72px]" : "w-[264px]",
        )}
      >
        <div
          className={cn(
            "flex h-16 shrink-0 items-center border-b border-border",
            collapsed ? "justify-center px-3" : "px-4",
          )}
        >
          <SidebarBrand collapsed={collapsed} />
        </div>
        <div className={cn("shrink-0 p-3", collapsed && "px-2.5")}>
          <WorkspaceSwitch isStudy={isStudy} collapsed={collapsed} />
        </div>
        <SidebarNav groups={groups} pathname={pathname} collapsed={collapsed} />
        <div className={cn("shrink-0 border-t border-border p-3", collapsed && "px-2.5")}>
          {collapsed ? (
            <div
              className="mb-2 grid h-9 place-items-center rounded-md bg-muted text-muted-foreground"
              title="Private teacher workspace"
            >
              <LockKeyhole className="size-4" />
            </div>
          ) : (
            <div className="mb-2 flex items-start gap-2 rounded-md border border-border bg-muted/40 p-2.5">
              <LockKeyhole className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <p className="text-[11px] leading-4 text-muted-foreground">
                Private workspace. Data stays tied to your account.
              </p>
            </div>
          )}
          <Button
            type="button"
            variant="ghost"
            size={collapsed ? "icon" : "sm"}
            onClick={() => setCollapsed((value) => !value)}
            className={cn("w-full text-muted-foreground", !collapsed && "justify-start")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <>
                <PanelLeftClose className="size-4" />
                Collapse sidebar
              </>
            )}
          </Button>
        </div>
      </aside>

      <div
        className={cn(
          "flex min-h-screen flex-col transition-[padding] duration-200",
          collapsed ? "lg:pl-[72px]" : "lg:pl-[264px]",
        )}
      >
        <header className="no-print sticky top-0 z-30 border-b border-border bg-white/90 backdrop-blur-md">
          <div className="flex h-16 items-center gap-2 px-3 sm:px-5 lg:px-7">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu className="size-5" />
            </Button>
            <Link
              href="/"
              className="flex min-w-0 items-center gap-2 lg:hidden"
              aria-label="ExamForge home"
            >
              <BrandLogo size="sidebar" />
              <span className="truncate text-sm font-semibold tracking-tight">
                ExamForge
              </span>
            </Link>
            <div className="hidden min-w-0 items-center gap-2 text-sm lg:flex">
              <span className="text-muted-foreground">
                {isStudy ? "Study workspace" : "Exam workspace"}
              </span>
              <span className="text-border">/</span>
              <span className="truncate font-medium text-foreground">
                {currentItem?.label ?? "Overview"}
              </span>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <HeaderAuth />
            </div>
          </div>
        </header>

        <main className={cn("flex-1", flush && "min-h-0")}>
          {flush ? (
            children
          ) : (
            <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
              {title ? (
              <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h1 className="type-page-title text-foreground">{title}</h1>
                  {description ? (
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                      {description}
                    </p>
                  ) : null}
                </div>
                {actions ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-1">
                    {actions}
                  </div>
                ) : null}
              </div>
            ) : null}
            {children}
          </div>
          )}
        </main>
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="w-[300px] max-w-[86vw] p-0"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("a")) setMobileOpen(false);
          }}
        >
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          <div className="flex h-16 shrink-0 items-center border-b border-border px-4 pr-12">
            <SidebarBrand />
          </div>
          <div className="shrink-0 p-3">
            <WorkspaceSwitch isStudy={isStudy} />
          </div>
          <SidebarNav
            groups={groups}
            pathname={pathname}
            onNavigate={() => setMobileOpen(false)}
          />
          <div className="mt-auto border-t border-border px-4 py-3">
            <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <LockKeyhole className="mt-0.5 size-3.5 shrink-0" />
              Private workspace. Data stays tied to your account.
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
