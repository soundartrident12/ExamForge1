"use client";

import {
  BookOpen,
  CalendarDays,
  Compass,
  FilePlus2,
  Files,
  GraduationCap,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  TrendingUp,
  UploadCloud,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { HeaderAuth } from "@/components/HeaderAuth";
import { useSyllabusUpload } from "@/components/syllabus/SyllabusUploadProvider";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
};

const COMMON_LIBRARY: NavItem = {
  href: "/syllabus",
  label: "Syllabus Library",
  icon: BookOpen,
};

const EXAM_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/dashboard/create", label: "Create Paper", icon: FilePlus2 },
  { href: "/papers", label: "Question Papers", icon: Files },
  { href: "/patterns", label: "Paper Patterns", icon: SlidersHorizontal },
];

const STUDY_ITEMS: NavItem[] = [
  { href: "/study", label: "Study Overview", icon: GraduationCap, exact: true },
  { href: "/study/planner", label: "Study Planner", icon: CalendarDays },
  { href: "/study/revision", label: "Smart Revision", icon: RefreshCw },
  { href: "/study/progress", label: "Learning Progress", icon: TrendingUp },
];

const ACCOUNT_ITEMS: NavItem[] = [
  { href: "/profile", label: "Profile", icon: UserRound },
  { href: "/settings", label: "Settings", icon: Settings },
];

// Study routes that remain reachable from within the Study workspace but are
// not part of the compact primary sidebar.
const EXTRA_STUDY_LABELS: Record<string, string> = {
  "/study/mind-maps": "Mind Maps",
  "/study/notes": "AI Notes",
  "/study/flashcards": "Flashcards",
  "/study/quizzes": "Practice Quiz",
  "/study/schedule": "Schedule",
  "/study/time-allocation": "Time Allocation",
};

const ACTIVE_NAV_CLASS =
  "bg-[#DBEAFE] text-[#1D4ED8] shadow-[inset_3px_0_0_#2563EB]";
const INACTIVE_NAV_CLASS =
  "text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#28384B]";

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
      role="group"
      aria-label="Switch workspace"
      className={cn(
        "grid rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-1",
        collapsed ? "grid-cols-1 gap-1" : "grid-cols-2 gap-1",
      )}
    >
      <Link
        href="/dashboard"
        title="Exam workspace"
        data-testid="workspace-switch-exam"
        aria-current={!isStudy ? "true" : undefined}
        className={cn(
          "flex min-h-8 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]",
          !isStudy
            ? "bg-white text-[#1D4ED8] shadow-sm ring-1 ring-[#E2E8F0]"
            : "text-[#64748B] hover:bg-white/70 hover:text-[#28384B]",
        )}
      >
        <Compass className="size-3.5 shrink-0" aria-hidden />
        {collapsed ? <span className="sr-only">Exam</span> : "Exam"}
      </Link>
      <Link
        href="/study"
        title="Study workspace"
        data-testid="workspace-switch-study"
        aria-current={isStudy ? "true" : undefined}
        className={cn(
          "flex min-h-8 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]",
          isStudy
            ? "bg-white text-[#1D4ED8] shadow-sm ring-1 ring-[#E2E8F0]"
            : "text-[#64748B] hover:bg-white/70 hover:text-[#28384B]",
        )}
      >
        <GraduationCap className="size-3.5 shrink-0" aria-hidden />
        {collapsed ? <span className="sr-only">Study</span> : "Study"}
      </Link>
    </div>
  );
}

function SectionLabel({
  label,
  collapsed,
  first = false,
}: {
  label: string;
  collapsed: boolean;
  first?: boolean;
}) {
  if (collapsed) {
    return (
      <div
        className={cn("mx-2 h-px bg-[#E2E8F0]", first ? "mb-2 mt-1" : "my-2")}
        aria-hidden="true"
      />
    );
  }
  return (
    <p
      className={cn(
        "px-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#94A3B8]",
        first ? "pb-1.5 pt-2" : "pb-1.5 pt-3.5",
      )}
    >
      {label}
    </p>
  );
}

function NavLinkRow({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]",
        collapsed && "justify-center px-0",
        active ? ACTIVE_NAV_CLASS : INACTIVE_NAV_CLASS,
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {collapsed ? <span className="sr-only">{item.label}</span> : item.label}
    </Link>
  );
}

function SidebarNav({
  pathname,
  isStudy,
  collapsed = false,
  onNavigate,
}: {
  pathname: string;
  isStudy: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { openUpload } = useSyllabusUpload();
  const workspaceItems = isStudy ? STUDY_ITEMS : EXAM_ITEMS;
  const libraryActive = isActivePath(pathname, COMMON_LIBRARY);

  return (
    <nav
      className="flex-1 overflow-y-auto overscroll-contain px-2.5 pb-4"
      aria-label="Workspace navigation"
    >
      <SectionLabel label="Common" collapsed={collapsed} first />
      <div className="space-y-0.5">
        <NavLinkRow
          item={COMMON_LIBRARY}
          active={libraryActive}
          collapsed={collapsed}
          onNavigate={onNavigate}
        />
        <button
          type="button"
          data-testid="nav-upload-syllabus"
          title={collapsed ? "Upload Syllabus" : undefined}
          onClick={() => {
            onNavigate?.();
            openUpload();
          }}
          className={cn(
            "flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]",
            collapsed && "justify-center px-0",
            INACTIVE_NAV_CLASS,
          )}
        >
          <UploadCloud className="size-4 shrink-0" aria-hidden />
          {collapsed ? (
            <span className="sr-only">Upload Syllabus</span>
          ) : (
            "Upload Syllabus"
          )}
        </button>
      </div>

      <SectionLabel label="Workspace switcher" collapsed={collapsed} />
      <WorkspaceSwitch isStudy={isStudy} collapsed={collapsed} />

      <div
        className="mt-2 space-y-0.5"
        aria-label={isStudy ? "Study workspace navigation" : "Exam workspace navigation"}
      >
        {workspaceItems.map((item) => (
          <NavLinkRow
            key={item.href}
            item={item}
            active={isActivePath(pathname, item)}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        ))}
      </div>

      <SectionLabel label="Account" collapsed={collapsed} />
      <div className="space-y-0.5">
        {ACCOUNT_ITEMS.map((item) => (
          <NavLinkRow
            key={item.href}
            item={item}
            active={isActivePath(pathname, item)}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        ))}
      </div>
    </nav>
  );
}

function SidebarBrand({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <Link
      href="/"
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]",
        collapsed ? "justify-center" : "",
      )}
      aria-label="ExamForge home"
    >
      <BrandLogo size="sidebar" />
      {collapsed ? null : (
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold leading-tight tracking-tight text-[#28384B]">
            ExamForge
          </span>
          <span className="block truncate text-[10px] font-medium uppercase tracking-[0.13em] text-[#64748B]">
            Academic workspace
          </span>
        </span>
      )}
    </Link>
  );
}

function breadcrumbFor(pathname: string, isStudy: boolean): string | null {
  const items = [...EXAM_ITEMS, ...STUDY_ITEMS, ...ACCOUNT_ITEMS, COMMON_LIBRARY];
  const current = items.find((item) => isActivePath(pathname, item));
  if (current) return current.label;
  if (isStudy) {
    const extra = Object.entries(EXTRA_STUDY_LABELS).find(
      ([href]) => pathname === href || pathname.startsWith(`${href}/`),
    );
    if (extra) return extra[1];
    return "Study workspace";
  }
  return "Overview";
}

export function DashboardShell({
  children,
  title,
  description,
  actions,
  flush = false,
  academic = false,
}: {
  children: ReactNode;
  title?: string;
  description?: string;
  actions?: ReactNode;
  /** Remove the centered content frame so a full-height workspace can fill the viewport. */
  flush?: boolean;
  academic?: boolean;
}) {
  const pathname = usePathname();
  const isStudy =
    pathname.startsWith("/study") || pathname.startsWith("/workspace");
  const isCommonLibrary =
    pathname === "/syllabus" || pathname.startsWith("/syllabus/");
  const scopeLabel = isCommonLibrary
    ? "Common"
    : isStudy
      ? "Study workspace"
      : "Exam workspace";
  const currentLabel = breadcrumbFor(pathname, isStudy);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className={cn("min-h-screen bg-background", academic && "study-academic")}>
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 hidden border-r border-[#E2E8F0] bg-white transition-[width] duration-200 lg:flex lg:flex-col",
          collapsed ? "w-[72px]" : "w-[264px]",
        )}
      >
        <div
          className={cn(
            "flex h-16 shrink-0 items-center border-b border-[#E2E8F0]",
            collapsed ? "justify-center px-3" : "px-4",
          )}
        >
          <SidebarBrand collapsed={collapsed} />
        </div>
        <SidebarNav
          pathname={pathname}
          isStudy={isStudy}
          collapsed={collapsed}
        />
        <div className={cn("shrink-0 border-t border-[#E2E8F0] p-3", collapsed && "px-2.5")}>
          {collapsed ? (
            <div
              className="mb-2 grid h-9 place-items-center rounded-md bg-[#F1F5F9] text-[#64748B]"
              title="Private teacher workspace"
            >
              <LockKeyhole className="size-4" aria-hidden />
            </div>
          ) : (
            <div className="mb-2 flex items-start gap-2 rounded-lg border border-[#E2E8F0] bg-[#FCFBF8] p-2.5">
              <LockKeyhole className="mt-0.5 size-3.5 shrink-0 text-[#64748B]" aria-hidden />
              <p className="text-[11px] leading-4 text-[#64748B]">
                Private workspace. Data stays tied to your account.
              </p>
            </div>
          )}
          <Button
            type="button"
            variant="ghost"
            size={collapsed ? "icon" : "sm"}
            onClick={() => setCollapsed((value) => !value)}
            className={cn(
              "w-full text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#28384B]",
              !collapsed && "justify-start",
            )}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden />
            ) : (
              <>
                <PanelLeftClose className="size-4" aria-hidden />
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
        <header className="no-print sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
          <div className="flex h-16 items-center gap-2 px-3 sm:px-5 lg:px-7">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu className="size-5" aria-hidden />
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
              <span className="text-[#64748B]">{scopeLabel}</span>
              <span className="text-[#CBD5E1]" aria-hidden>
                /
              </span>
              <span className="truncate font-medium text-[#28384B]">
                {currentLabel}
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
                    <h1
                      className={
                        academic
                          ? "font-[Georgia,serif] text-4xl font-bold tracking-tight text-[#28384B] sm:text-5xl"
                          : "type-page-title text-foreground"
                      }
                    >
                      {title}
                    </h1>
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
          className="w-[300px] max-w-[86vw] gap-0 border-r border-[#E2E8F0] bg-white p-0"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("a")) setMobileOpen(false);
          }}
        >
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          <div className="flex h-16 shrink-0 items-center border-b border-[#E2E8F0] px-4 pr-12">
            <SidebarBrand />
          </div>
          <SidebarNav
            pathname={pathname}
            isStudy={isStudy}
            onNavigate={() => setMobileOpen(false)}
          />
          <div className="mt-auto border-t border-[#E2E8F0] px-4 py-3">
            <div className="flex items-start gap-2 text-xs leading-5 text-[#64748B]">
              <LockKeyhole className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Private workspace. Data stays tied to your account.
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
