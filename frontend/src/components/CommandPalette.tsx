"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Building2,
  Languages,
  LayoutDashboard,
  Navigation,
  Package,
  Palette,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Siren,
  Stethoscope,
  User,
  X,
  Zap,
} from "lucide-react";
import { useI18n, type Locale, type TranslationKey } from "@/lib/i18n";
import { useAuth } from "@/lib/authContext";
import type { UserRole } from "@/db/dexie";
import { useClinicalMotion } from "@/lib/motion";

type Copy = Record<Locale, string>;
const c = (en: string, bn: string): Copy => ({ en, bn });

const THEME_KEY = "awaregrid_theme";
const THEME_EVENT = "awaregrid-theme-change";

type ThemeChoice = "light" | "aurora" | "ocean" | "dark" | "system";

function applyThemeChoice(choice: ThemeChoice) {
  const resolved =
    choice === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : choice;
  document.documentElement.dataset.theme = resolved;
  try {
    window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* private mode: still apply for this page view */
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface PaletteItem {
  id: string;
  group: "stewardship" | "critical" | "network" | "presets" | "radar" | "preferences";
  label: string;
  subtitle?: string;
  keywords: string;
  badge?: string;
  badgeTone?: "brand" | "danger" | "info" | "success" | "neutral";
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface RouteDef {
  href: string;
  group: "stewardship" | "critical" | "network";
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
  roles?: UserRole[];
  publicPreview?: boolean;
  keywords: string;
}

const STEWARDSHIP: UserRole[] = ["dispenser", "pharmacist", "auditor", "admin"];
const CRITICAL_CARE: UserRole[] = ["dispatcher", "admin"];

const ROUTE_DEFS: RouteDef[] = [
  { href: "/dashboard", group: "stewardship", labelKey: "nav.dashboard", icon: LayoutDashboard, roles: STEWARDSHIP, publicPreview: true, keywords: "home overview command center" },
  { href: "/dashboard/triage", group: "stewardship", labelKey: "nav.triage", icon: Stethoscope, roles: STEWARDSHIP, publicPreview: true, keywords: "rxsolve antibiotic aware triage" },
  { href: "/dashboard/inventory", group: "stewardship", labelKey: "nav.inventory", icon: Package, roles: STEWARDSHIP, keywords: "freshstock fefo stock expiry" },
  { href: "/dashboard/sync", group: "stewardship", labelKey: "nav.sync", icon: RefreshCw, roles: STEWARDSHIP, keywords: "syncsafe offline queue conflict" },
  { href: "/dashboard/analytics", group: "stewardship", labelKey: "nav.analytics", icon: BarChart3, roles: STEWARDSHIP, publicPreview: true, keywords: "stewardlens aware target dispense" },
  { href: "/dispatch", group: "critical", labelKey: "nav.dispatch", icon: Siren, roles: CRITICAL_CARE, publicPreview: true, keywords: "carematch pulsescore lockstep icu blood" },
  { href: "/copilot", group: "critical", labelKey: "nav.copilot", icon: Bot, roles: CRITICAL_CARE, publicPreview: true, keywords: "shastho copilot ai intake bangla" },
  { href: "/race-lab", group: "critical", labelKey: "nav.racelab", icon: Zap, roles: CRITICAL_CARE, publicPreview: true, keywords: "racelab concurrency lockstep 25 requests" },
  { href: "/radar", group: "network", labelKey: "nav.radar", icon: Navigation, publicPreview: true, keywords: "careradar map hospital blood bank pharmacy" },
  { href: "/insights", group: "network", labelKey: "nav.insights", icon: Activity, roles: ["dispatcher", "hospital_admin", "blood_bank_officer", "auditor", "admin"], keywords: "network insights grid telemetry" },
  { href: "/facility", group: "network", labelKey: "nav.facility", icon: Building2, roles: ["hospital_admin", "blood_bank_officer", "admin"], keywords: "facilitydesk beds blood stock holds" },
  { href: "/admin", group: "network", labelKey: "nav.admin", icon: Shield, roles: ["admin"], keywords: "admin audit governance" },
  { href: "/story", group: "network", labelKey: "nav.dashboard", icon: BookOpen, publicPreview: true, keywords: "story farmgate case walkthrough" },
  { href: "/dashboard/profile", group: "network", labelKey: "nav.profile", icon: User, keywords: "profile account role" },
  { href: "/dashboard/settings", group: "network", labelKey: "nav.settings", icon: Settings, keywords: "settings preferences" },
];

function canSeeRoute(route: RouteDef, role: UserRole | undefined): boolean {
  if (!role) return Boolean(route.publicPreview);
  return !route.roles || route.roles.includes(role);
}

const GROUP_LABELS: Record<PaletteItem["group"], Copy> = {
  stewardship: c("Antibiotic Stewardship", "অ্যান্টিবায়োটিক স্টুয়ার্ডশিপ"),
  critical: c("Critical Care & Dispatch", "জরুরি চিকিৎসা ও ডিসপ্যাচ"),
  network: c("Network, Facility & Account", "নেটওয়ার্ক, হাসপাতাল ও অ্যাকাউন্ট"),
  presets: c("Dispatch Case Presets", "ডিসপ্যাচ কেস প্রিসেট"),
  radar: c("CareRadar Quick Zones", "CareRadar দ্রুত এলাকা"),
  preferences: c("Language & Theme", "ভাষা ও থিম"),
};

const BADGE_CLASSES: Record<NonNullable<PaletteItem["badgeTone"]>, string> = {
  brand: "bg-brand-soft text-brand-ink border-brand/25",
  danger: "bg-danger-soft text-danger-ink border-danger/30",
  info: "bg-info-soft text-info-ink border-info/30",
  success: "bg-success-soft text-success-ink border-success/30",
  neutral: "bg-fill text-ink-2 border-line",
};

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const { locale, setLocale, t } = useI18n();
  const { user } = useAuth();
  const userRole = user?.role;
  const { reduced, cardTransition } = useClinicalMotion();
  const L = useCallback((copy: Copy) => copy[locale] ?? copy.en, [locale]);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const optionRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const titleId = useId();
  const listboxId = useId();

  const closePalette = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    onOpenChange(false);
  }, [onOpenChange]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (open) {
          closePalette();
        } else {
          setQuery("");
          setActiveIndex(0);
          onOpenChange(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePalette, open, onOpenChange]);

  // Focus management when opening/closing
  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const frame = window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(frame);
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [open]);

  const navigate = useCallback(
    (href: string) => {
      closePalette();
      router.push(href);
    },
    [closePalette, router],
  );

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    for (const route of ROUTE_DEFS) {
      if (!canSeeRoute(route, userRole)) continue;
      const label =
        route.href === "/story"
          ? L(c("Farmgate Case Story", "ফার্মগেট কেস স্টোরি"))
          : t(route.labelKey);
      items.push({
        id: `route-${route.href}`,
        group: route.group,
        label,
        subtitle: route.href,
        keywords: `${label} ${route.href} ${route.keywords}`,
        icon: route.icon,
        onSelect: () => navigate(route.href),
      });
    }

    if (!userRole || CRITICAL_CARE.includes(userRole)) {
      items.push(
        {
          id: "preset-farmgate",
          group: "presets",
          label: L(c("Farmgate Infeasible Case (O− + ICU)", "ফার্মগেট অসম্ভব কেস (O− + আইসিইউ)")),
          subtitle: L(c("Open Dispatch with ConflictProof proof", "ConflictProof প্রমাণসহ ডিসপ্যাচ খুলুন")),
          keywords: "farmgate infeasible conflictproof o- icu preset dispatch",
          badge: "RED",
          badgeTone: "danger",
          icon: Siren,
          onSelect: () => navigate("/dispatch"),
        },
        {
          id: "preset-stroke",
          group: "presets",
          label: L(c("Acute Stroke / Golden Hour", "তীব্র স্ট্রোক / গোল্ডেন আওয়ার")),
          subtitle: L(c("NEWS2 ≥ 7 · ICU + Neurology routing", "NEWS2 ≥ ৭ · আইসিইউ ও নিউরোলজি রাউটিং")),
          keywords: "stroke golden hour news2 dispatch preset",
          badge: "NEWS2",
          badgeTone: "info",
          icon: Activity,
          onSelect: () => navigate("/dispatch"),
        },
        {
          id: "preset-trauma",
          group: "presets",
          label: L(c("Polytrauma + Ventilator + Blood", "পলিট্রমা + ভেন্টিলেটর + রক্ত")),
          subtitle: L(c("LockStep multi-resource reservation", "LockStep একসাথে বেড ও রক্ত সংরক্ষণ")),
          keywords: "polytrauma ventilator blood lockstep dispatch preset",
          badge: "LockStep",
          badgeTone: "brand",
          icon: Zap,
          onSelect: () => navigate("/dispatch"),
        },
      );
    }

    items.push(
      {
        id: "radar-dhaka",
        group: "radar",
        label: L(c("CareRadar · Dhaka Medical & Farmgate", "CareRadar · ঢাকা মেডিকেল ও ফার্মগেট")),
        subtitle: L(c("24/7 ICU, blood banks & pharmacies nearby", "কাছাকাছি ২৪/৭ আইসিইউ, ব্লাড ব্যাংক ও ফার্মেসি")),
        keywords: "radar dhaka farmgate hospital blood bank pharmacy",
        badge: "24/7",
        badgeTone: "success",
        icon: Navigation,
        onSelect: () => navigate("/radar"),
      },
      {
        id: "radar-chattogram",
        group: "radar",
        label: L(c("CareRadar · Chattogram & Divisional Hubs", "CareRadar · চট্টগ্রাম ও বিভাগীয় কেন্দ্র")),
        subtitle: L(c("Regional emergency & blood availability", "আঞ্চলিক জরুরি সেবা ও রক্তের মজুদ")),
        keywords: "radar chattogram sylhet rajshahi hub",
        icon: Navigation,
        onSelect: () => navigate("/radar"),
      },
    );

    items.push(
      {
        id: "pref-lang",
        group: "preferences",
        label: locale === "en" ? "Switch to বাংলা (Bangla)" : "Switch to English (EN)",
        subtitle: L(c("Toggle interface language", "ভাষা পরিবর্তন করুন")),
        keywords: "language bangla english bn en locale toggle",
        badge: locale === "en" ? "BN" : "EN",
        badgeTone: "brand",
        icon: Languages,
        onSelect: () => {
          setLocale(locale === "en" ? "bn" : "en");
          closePalette();
        },
      },
      {
        id: "pref-theme-light",
        group: "preferences",
        label: L(c("Theme: Clinic Light", "থিম: ক্লিনিক লাইট")),
        subtitle: L(c("Calm and bright clinical surface", "শান্ত ও উজ্জ্বল ক্লিনিক্যাল থিম")),
        keywords: "theme light clinic bright",
        icon: Palette,
        onSelect: () => {
          applyThemeChoice("light");
          closePalette();
        },
      },
      {
        id: "pref-theme-ocean",
        group: "preferences",
        label: L(c("Theme: Ocean Night", "থিম: সমুদ্র রাত")),
        subtitle: L(c("Deep blue-teal low-glare mode", "গভীর নীল-টিল কম আলো")),
        keywords: "theme ocean night dark blue",
        icon: Palette,
        onSelect: () => {
          applyThemeChoice("ocean");
          closePalette();
        },
      },
      {
        id: "pref-theme-dark",
        group: "preferences",
        label: L(c("Theme: Night Shift (ICU)", "থিম: নাইট শিফট")),
        subtitle: L(c("Low glare for ICU night duty", "রাতের ডিউটির জন্য চোখের আরাম")),
        keywords: "theme dark night shift icu",
        icon: Palette,
        onSelect: () => {
          applyThemeChoice("dark");
          closePalette();
        },
      },
    );

    return items;
  }, [L, closePalette, locale, navigate, setLocale, t, userRole]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.subtitle && item.subtitle.toLowerCase().includes(q)) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [allItems, query]);

  const grouped = useMemo(() => {
    const order: PaletteItem["group"][] = [
      "stewardship",
      "critical",
      "presets",
      "radar",
      "network",
      "preferences",
    ];
    return order
      .map((group) => ({
        group,
        label: L(GROUP_LABELS[group]),
        items: filteredItems.filter((item) => item.group === group),
      }))
      .filter((section) => section.items.length > 0);
  }, [L, filteredItems]);

  const flatItems = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);
  const safeActiveIndex = flatItems.length > 0 ? Math.min(activeIndex, flatItems.length - 1) : 0;

  useEffect(() => {
    const active = flatItems[safeActiveIndex];
    if (active) {
      optionRefs.current[active.id]?.scrollIntoView({ block: "nearest" });
    }
  }, [safeActiveIndex, flatItems]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePalette();
      return;
    }
    if (flatItems.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      flatItems[safeActiveIndex]?.onSelect();
    }
  };

  const activeItem = flatItems[safeActiveIndex];

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[10vh] sm:pt-[14vh]"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={handleKeyDown}
        >
          <motion.div
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduced ? undefined : { opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={closePalette}
            className="fixed inset-0 bg-ink/35 backdrop-blur-xs"
            aria-hidden="true"
          />

          <motion.div
            initial={reduced ? false : { opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? undefined : { opacity: 0, scale: 0.97, y: -8 }}
            transition={cardTransition}
            className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_24px_70px_rgb(10_30_40/0.28)]"
          >
            <h2 id={titleId} className="sr-only">
              {L(c("Quick command palette", "দ্রুত কমান্ড প্যালেট"))}
            </h2>

            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-3" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listboxId}
                aria-activedescendant={activeItem ? `cmd-opt-${activeItem.id}` : undefined}
                aria-autocomplete="list"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder={L(c("Jump to a route, dispatch preset, CareRadar zone, or theme…", "রুট, ডিসপ্যাচ প্রিসেট, CareRadar বা থিম খুঁজুন…"))}
                className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none"
              />
              <button
                type="button"
                onClick={closePalette}
                aria-label={L(c("Close command palette", "কমান্ড প্যালেট বন্ধ করুন"))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-fill text-ink-2 transition hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </div>

            <div
              id={listboxId}
              role="listbox"
              aria-label={L(c("Available commands", "উপলব্ধ কমান্ডসমূহ"))}
              className="max-h-[min(60vh,26rem)] overflow-y-auto p-2"
            >
              {grouped.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-ink-3">
                  {L(c("No matching routes or actions.", "কোনো মিল পাওয়া যায়নি।"))}
                </p>
              ) : (
                grouped.map((section) => (
                  <div key={section.group} className="mb-2 last:mb-0">
                    <p className="px-3 py-1.5 text-[11px] font-bold tracking-wider text-ink-3 uppercase">
                      {section.label}
                    </p>
                    <div className="space-y-0.5">
                      {section.items.map((item) => {
                        const globalIdx = flatItems.findIndex((x) => x.id === item.id);
                        const isSelected = globalIdx === safeActiveIndex;
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.id}
                            id={`cmd-opt-${item.id}`}
                            ref={(el) => {
                              optionRefs.current[item.id] = el;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onMouseEnter={() => setActiveIndex(globalIdx)}
                            onClick={item.onSelect}
                            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                              isSelected
                                ? "bg-brand-soft text-brand-ink"
                                : "text-ink-2 hover:bg-fill hover:text-ink"
                            }`}
                          >
                            <span
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                                isSelected
                                  ? "border-brand/25 bg-surface text-brand-ink"
                                  : "border-line/70 bg-fill text-ink-3"
                              }`}
                            >
                              <Icon aria-hidden="true" className="h-4 w-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-ink">
                                {item.label}
                              </span>
                              {item.subtitle && (
                                <span className="block truncate text-xs text-ink-3">
                                  {item.subtitle}
                                </span>
                              )}
                            </span>
                            {item.badge && (
                              <span
                                className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                                  BADGE_CLASSES[item.badgeTone ?? "neutral"]
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-fill/60 px-4 py-2 text-[11px] text-ink-3">
              <div className="flex items-center gap-3">
                <span>
                  <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                    ↑↓
                  </kbd>{" "}
                  {L(c("Navigate", "নেভিগেট"))}
                </span>
                <span>
                  <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                    ↵
                  </kbd>{" "}
                  {L(c("Open", "খুলুন"))}
                </span>
                <span>
                  <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                    Esc
                  </kbd>{" "}
                  {L(c("Close", "বন্ধ"))}
                </span>
              </div>
              <span className="font-medium text-ink-2">
                {L(c("ShasthoGrid Quick Jump", "স্বাস্থ্যগ্রিড দ্রুত নেভিগেশন"))}
              </span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
