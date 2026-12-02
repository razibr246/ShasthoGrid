"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  ClipboardList,
  Database,
  Download,
  FileSpreadsheet,
  Filter,
  Pill,
  RefreshCw,
  Search,
  ShieldCheck,
  WifiOff,
  X,
} from "lucide-react";
import { AuthGuard } from "@/components/AuthGuard";
import { KpiGauge } from "@/components/KpiGauge";
import { SegmentedTabs, type SegmentedTabItem } from "@/components/SegmentedTabs";
import { StatusBadge } from "@/components/StatusBadge";
import {
  getDb,
  type AwareVerdictCategory,
  type BatchRecord,
  type DispenseRecord,
  type DispenseStatus,
  type SessionUser,
} from "@/db/dexie";
import {
  fetchLakehouseNdjson,
  getStewardshipAnalytics,
  listDispenses,
  type Dispense,
  type StewardshipAnalytics,
} from "@/lib/api";
import { useI18n } from "@/lib/i18n";

function formatSyndrome(code: string): string {
  return code
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function buildOfflineAnalytics(
  user: SessionUser,
  dispenses: DispenseRecord[],
  batches: BatchRecord[]
): StewardshipAnalytics {
  const dispensed = dispenses.filter((d) => d.status === "DISPENSED");
  const access_count = dispensed.filter((d) => d.aware_category === "ACCESS").length;
  const watch_count = dispensed.filter((d) => d.aware_category === "WATCH").length;
  const reserve_count = dispensed.filter((d) => d.aware_category === "RESERVE").length;
  const no_antibiotic_count = dispensed.filter((d) => d.aware_category === "NO_ANTIBIOTIC").length;
  const antibiotic_dispensed = access_count + watch_count + reserve_count;
  const access_ratio_pct =
    antibiotic_dispensed > 0
      ? Number(((access_count / antibiotic_dispensed) * 100).toFixed(1))
      : 0;

  const nowMs = Date.now();
  const in14DaysMs = nowMs + 14 * 86_400_000;
  let expiring_soon_count = 0;
  let stocked_out_count = 0;
  for (const b of batches) {
    if (b.qty_remaining <= 0) {
      stocked_out_count += 1;
    } else {
      const expMs = Date.parse(`${b.expiry_date.slice(0, 10)}T00:00:00Z`);
      if (Number.isFinite(expMs) && expMs > nowMs && expMs <= in14DaysMs) {
        expiring_soon_count += 1;
      }
    }
  }

  return {
    clinic_id: user.clinic_id,
    clinic_name: user.clinic_name,
    total_dispensed: dispensed.length,
    antibiotic_dispensed,
    access_count,
    watch_count,
    reserve_count,
    no_antibiotic_count,
    access_ratio_pct,
    target_access_pct: 60.0,
    meets_who_target: access_ratio_pct >= 60.0,
    expiring_soon_count,
    stocked_out_count,
  };
}

type AnalyticsView = "overview" | "syndromes" | "dispenses";

function AnalyticsContent({ user }: { user: SessionUser }) {
  const { locale, t } = useI18n();
  const bn = locale === "bn";
  const [analytics, setAnalytics] = useState<StewardshipAnalytics | null>(null);
  const [dispenses, setDispenses] = useState<Dispense[]>([]);
  const [dataSource, setDataSource] = useState<"live" | "offline">("live");
  const [activeView, setActiveView] = useState<AnalyticsView>("overview");
  const [tierFilter, setTierFilter] = useState<AwareVerdictCategory | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<DispenseStatus | "ALL">("ALL");
  const [syndromeFilter, setSyndromeFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      const database = getDb();
      const online = typeof window !== "undefined" && window.navigator.onLine;

      if (online) {
        try {
          const [stats, dispList] = await Promise.all([
            getStewardshipAnalytics(),
            listDispenses(),
          ]);
          setAnalytics(stats);
          setDispenses(dispList);
          setDataSource("live");
          setLoading(false);
          setRefreshing(false);
          return;
        } catch {
          // Fall through to Dexie
        }
      }

      try {
        const [localDispenses, localBatches] = await Promise.all([
          database.dispenses.where("clinic_id").equals(user.clinic_id).toArray(),
          database.batches.where("clinic_id").equals(user.clinic_id).toArray(),
        ]);
        setDispenses(localDispenses);
        setAnalytics(buildOfflineAnalytics(user, localDispenses, localBatches));
        setDataSource("offline");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAnalytics();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAnalytics]);

  const clearAllFilters = useCallback(() => {
    setTierFilter("ALL");
    setStatusFilter("ALL");
    setSyndromeFilter(null);
    setSearchQuery("");
  }, []);

  const hasActiveFilters =
    tierFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    syndromeFilter !== null ||
    searchQuery.trim() !== "";

  const filteredDispenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dispenses.filter((d) => {
      if (tierFilter !== "ALL" && d.aware_category !== tierFilter) return false;
      if (statusFilter !== "ALL" && d.status !== statusFilter) return false;
      if (syndromeFilter && d.syndrome_code !== syndromeFilter) return false;
      if (!q) return true;
      const syndrome = d.syndrome_code.toLowerCase();
      const drug = (d.generic_name ?? d.drug_code ?? "symptomatic").toLowerCase();
      return syndrome.includes(q) || drug.includes(q);
    });
  }, [dispenses, tierFilter, statusFilter, syndromeFilter, searchQuery]);

  const tierCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<AwareVerdictCategory | "ALL", number> = {
      ALL: 0,
      ACCESS: 0,
      WATCH: 0,
      RESERVE: 0,
      NO_ANTIBIOTIC: 0,
    };
    for (const d of dispenses) {
      if (statusFilter !== "ALL" && d.status !== statusFilter) continue;
      if (syndromeFilter && d.syndrome_code !== syndromeFilter) continue;
      if (q) {
        const syndrome = d.syndrome_code.toLowerCase();
        const drug = (d.generic_name ?? d.drug_code ?? "symptomatic").toLowerCase();
        if (!syndrome.includes(q) && !drug.includes(q)) continue;
      }
      counts.ALL += 1;
      counts[d.aware_category] += 1;
    }
    return counts;
  }, [dispenses, statusFilter, syndromeFilter, searchQuery]);

  const statusCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<DispenseStatus | "ALL", number> = {
      ALL: 0,
      DISPENSED: 0,
      PENDING_APPROVAL: 0,
      REJECTED: 0,
      DRAFT: 0,
      VOIDED: 0,
    };
    for (const d of dispenses) {
      if (tierFilter !== "ALL" && d.aware_category !== tierFilter) continue;
      if (syndromeFilter && d.syndrome_code !== syndromeFilter) continue;
      if (q) {
        const syndrome = d.syndrome_code.toLowerCase();
        const drug = (d.generic_name ?? d.drug_code ?? "symptomatic").toLowerCase();
        if (!syndrome.includes(q) && !drug.includes(q)) continue;
      }
      counts.ALL += 1;
      counts[d.status] = (counts[d.status] ?? 0) + 1;
    }
    return counts;
  }, [dispenses, tierFilter, syndromeFilter, searchQuery]);

  const pendingApprovals = useMemo(
    () => dispenses.filter((d) => d.status === "PENDING_APPROVAL").length,
    [dispenses]
  );

  const watchReserveStats = useMemo(() => {
    const watchReserve = (analytics?.watch_count ?? 0) + (analytics?.reserve_count ?? 0);
    const abxTotal = analytics?.antibiotic_dispensed ?? 0;
    const pct = abxTotal > 0 ? Math.round((watchReserve / abxTotal) * 100) : 0;
    return { count: watchReserve, pct };
  }, [analytics]);

  const topSyndromes = useMemo(() => {
    const map = new Map<string, { code: string; total: number; access: number; watchReserve: number }>();
    for (const d of dispenses) {
      const entry = map.get(d.syndrome_code) ?? {
        code: d.syndrome_code,
        total: 0,
        access: 0,
        watchReserve: 0,
      };
      entry.total += 1;
      if (d.aware_category === "ACCESS") entry.access += 1;
      if (d.aware_category === "WATCH" || d.aware_category === "RESERVE") entry.watchReserve += 1;
      map.set(d.syndrome_code, entry);
    }
    return [...map.values()].sort((a, b) => b.total - a.total).slice(0, 5);
  }, [dispenses]);

  const topDrugs = useMemo(() => {
    const map = new Map<
      string,
      { label: string; category: AwareVerdictCategory; count: number; totalQty: number }
    >();
    for (const d of dispenses) {
      const label = d.generic_name ?? d.drug_code ?? (bn ? "লক্ষণভিত্তিক (অ্যান্টিবায়োটিক নয়)" : "Symptomatic (No Antibiotic)");
      const key = `${label}::${d.aware_category}`;
      const entry = map.get(key) ?? {
        label,
        category: d.aware_category,
        count: 0,
        totalQty: 0,
      };
      entry.count += 1;
      entry.totalQty += d.qty;
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 5);
  }, [dispenses, bn]);

  const totalForBars = Math.max(
    1,
    (analytics?.access_count ?? 0) +
      (analytics?.watch_count ?? 0) +
      (analytics?.reserve_count ?? 0) +
      (analytics?.no_antibiotic_count ?? 0)
  );

  const distributionRows = [
    { key: "ACCESS" as const, count: analytics?.access_count ?? 0, barColor: "bg-success" },
    { key: "WATCH" as const, count: analytics?.watch_count ?? 0, barColor: "bg-warn" },
    { key: "RESERVE" as const, count: analytics?.reserve_count ?? 0, barColor: "bg-danger" },
    { key: "NO_ANTIBIOTIC" as const, count: analytics?.no_antibiotic_count ?? 0, barColor: "bg-info" },
  ];

  const tierFilterOptions: ReadonlyArray<{ value: AwareVerdictCategory | "ALL"; label: string }> = [
    { value: "ALL", label: t("common.all") },
    { value: "ACCESS", label: t("aware.ACCESS") },
    { value: "WATCH", label: t("aware.WATCH") },
    { value: "RESERVE", label: t("aware.RESERVE") },
    { value: "NO_ANTIBIOTIC", label: t("aware.NO_ANTIBIOTIC") },
  ];

  const statusFilterOptions: ReadonlyArray<{ value: DispenseStatus | "ALL"; label: string }> = [
    { value: "ALL", label: t("common.all") },
    { value: "DISPENSED", label: t("status.DISPENSED") },
    { value: "PENDING_APPROVAL", label: t("status.PENDING_APPROVAL") },
    { value: "REJECTED", label: t("status.REJECTED") },
  ];

  const viewTabs: ReadonlyArray<SegmentedTabItem<AnalyticsView>> = [
    {
      value: "overview",
      label: bn ? "সারসংক্ষেপ" : "Overview",
      icon: BarChart3,
    },
    {
      value: "syndromes",
      label: bn ? "সিনড্রোম ও ওষুধ" : "Syndromes & Regimens",
      icon: Pill,
      badge:
        topSyndromes.length > 0 ? (
          <span className="rounded-full bg-fill px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-ink-2">
            {topSyndromes.length}
          </span>
        ) : undefined,
    },
    {
      value: "dispenses",
      label: bn ? "ডিস্পেন্স লগ" : "Dispense Log",
      icon: ClipboardList,
      badge: (
        <span className="rounded-full bg-brand/15 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-brand-ink">
          {filteredDispenses.length}
        </span>
      ),
    },
  ];

  const showOverviewSections = activeView === "overview";
  const showSyndromeSections = activeView === "overview" || activeView === "syndromes";
  const showDispenseSection = activeView === "overview" || activeView === "dispenses";

  const handleExportCsv = () => {
    const header = ["syndrome_code", "drug", "aware_category", "qty", "status"];
    const rows = filteredDispenses.map((d) => [
      d.syndrome_code,
      (d.generic_name ?? d.drug_code ?? "Symptomatic").replaceAll('"', '""'),
      d.aware_category,
      String(d.qty),
      d.status,
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.map((v) => `"${v}"`).join(","))].join("\n");
    triggerDownload("shasthogrid-stewardlens-dispenses.csv", csv, "text/csv;charset=utf-8");
    setExportStatus(bn ? "ডি-আইডেন্টিফায়েড CSV ডাউনলোড হয়েছে।" : "De-identified CSV exported.");
  };

  const handleExportLakehouse = async () => {
    try {
      const ndjson = await fetchLakehouseNdjson();
      triggerDownload("shasthogrid-stewardship-lakehouse.ndjson", ndjson, "application/x-ndjson");
      setExportStatus(bn ? "Lakehouse NDJSON ডাউনলোড হয়েছে।" : "Lakehouse NDJSON exported.");
    } catch {
      setExportStatus(
        bn
          ? "অফলাইন অবস্থায় Lakehouse NDJSON পাওয়া যায়নি; CSV ব্যবহার করুন।"
          : "Lakehouse NDJSON unavailable offline; use CSV export instead."
      );
    }
  };

  const canSeeCriticalInsights = ["dispatcher", "hospital_admin", "blood_bank_officer", "auditor", "admin"].includes(
    user.role
  );

  return (
    <div className="space-y-6">
      {/* HEADER + ACTIONS */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              {t("analytics.title")}
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                dataSource === "live"
                  ? "border-success/40 bg-success-soft text-success-ink"
                  : "border-warn/50 bg-warn-soft text-warn-ink"
              }`}
            >
              {dataSource === "live" ? (
                <Database aria-hidden="true" className="h-3.5 w-3.5" />
              ) : (
                <WifiOff aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              {dataSource === "live"
                ? bn
                  ? "লাইভ এপিআই"
                  : "Live API"
                : bn
                ? "অফলাইন ক্যাশ"
                : "Offline Cache"}
            </span>
          </div>
          <p className="text-sm text-ink-2">{t("analytics.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAnalytics(true)}
            disabled={refreshing}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-brand/40 hover:bg-canvas disabled:opacity-60"
          >
            <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {bn ? "হালনাগাদ" : "Refresh"}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredDispenses.length === 0}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-brand/40 hover:bg-canvas disabled:opacity-50"
          >
            <FileSpreadsheet aria-hidden="true" className="h-3.5 w-3.5 text-brand-ink" />
            {bn ? "CSV ডাউনলোড" : "Export CSV"}
          </button>
          <button
            type="button"
            onClick={() => void handleExportLakehouse()}
            disabled={dataSource === "offline"}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            {bn ? "লেকহাউস NDJSON" : "Lakehouse NDJSON"}
          </button>
          {canSeeCriticalInsights && (
            <Link
              href="/insights"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-brand/35 bg-brand-soft px-3.5 py-2 text-xs font-semibold text-brand-ink transition hover:border-brand"
            >
              <Activity aria-hidden="true" className="h-3.5 w-3.5" />
              {bn ? "আইসিইউ ও রক্ত ইনসাইটস" : "Critical-Care Insights"}
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>

      {exportStatus && (
        <p role="status" aria-live="polite" className="rounded-xl border border-brand/30 bg-brand-soft px-3.5 py-2 text-xs font-medium text-brand-ink">
          {exportStatus}
        </p>
      )}

      {dataSource === "offline" && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-warn/50 bg-warn-soft px-4 py-2.5 text-xs font-medium text-warn-ink">
          <WifiOff aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>
            {bn
              ? "অফলাইন মোড: স্থানীয় Dexie সংরক্ষণ থেকে হিসাব দেখানো হচ্ছে। অনলাইনে এলে সার্ভারের সাথে মিলিয়ে নিন।"
              : "Offline mode: displaying analytics computed from local Dexie storage. Refresh when online to sync."}
          </span>
        </div>
      )}

      {/* VIEW FILTER TABS */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          items={viewTabs}
          value={activeView}
          onChange={setActiveView}
          ariaLabel={bn ? "অ্যানালিটিক্স ভিউ ফিল্টার" : "Analytics view filter"}
          mode="tabs"
          size="md"
          layoutId="analytics-view-tabs"
        />
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-brand/40 bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-ink transition hover:border-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
            {bn ? "সব ফিল্টার মুছুন" : "Clear filters"}
          </button>
        )}
      </div>

      {/* LAYOUT-MATCHED BENTO SKELETON */}
      {loading && (
        <div
          aria-busy="true"
          aria-label={t("common.loading")}
          className="space-y-6 motion-safe:animate-pulse"
        >
          {/* KPI Row Skeleton */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="mac-card p-4">
                <div className="flex items-center justify-between">
                  <div className="h-3.5 w-28 rounded-md bg-fill" />
                  <div className="h-4 w-4 rounded-full bg-fill" />
                </div>
                <div className="mt-3 h-7 w-20 rounded-md bg-fill" />
                <div className="mt-2 h-3 w-36 rounded-md bg-fill/80" />
              </div>
            ))}
          </div>

          {/* KpiGauge Skeleton */}
          <div className="mac-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1.5">
                <div className="h-4 w-44 rounded-md bg-fill" />
                <div className="h-3 w-56 rounded-md bg-fill/80" />
              </div>
              <div className="h-7 w-32 rounded-full bg-fill" />
            </div>
            <div className="mt-4 space-y-2">
              <div className="flex items-baseline justify-between">
                <div className="h-3.5 w-28 rounded-md bg-fill" />
                <div className="h-7 w-16 rounded-md bg-fill" />
              </div>
              <div className="h-4 w-full rounded-full bg-fill" />
            </div>
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="rounded-lg border border-line bg-canvas p-3">
                  <div className="h-5 w-20 rounded-full bg-fill" />
                  <div className="mt-2.5 h-6 w-12 rounded-md bg-fill" />
                </div>
              ))}
            </div>
          </div>

          {/* 3-Column Bento Chart/List Skeleton */}
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="mac-card p-5 space-y-4">
              <div className="h-4 w-36 rounded-md bg-fill" />
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex justify-between">
                    <div className="h-5 w-20 rounded-full bg-fill" />
                    <div className="h-3.5 w-14 rounded-md bg-fill" />
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-fill" />
                </div>
              ))}
            </div>
            <div className="mac-card p-5 space-y-4">
              <div className="h-4 w-44 rounded-md bg-fill" />
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex justify-between">
                    <div className="h-3.5 w-32 rounded-md bg-fill" />
                    <div className="h-3.5 w-14 rounded-md bg-fill" />
                  </div>
                  <div className="h-2 w-full rounded-full bg-fill" />
                </div>
              ))}
            </div>
            <div className="mac-card p-5 space-y-3">
              <div className="h-4 w-40 rounded-md bg-fill" />
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2.5">
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-28 rounded-md bg-fill" />
                    <div className="h-2.5 w-20 rounded-md bg-fill/80" />
                  </div>
                  <div className="h-5 w-16 rounded-full bg-fill" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUMMARY TILES */}
      {showOverviewSections && analytics && (
        <section aria-label={bn ? "মূল স্টুয়ার্ডশিপ সূচক" : "Key stewardship metrics"} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="mac-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-ink-2">
              <span>{bn ? "WHO অ্যাক্সেস অনুপাত" : "WHO Access Share"}</span>
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-success-ink" />
            </div>
            <p className="mt-2 text-2xl font-extrabold tabular-nums text-ink">
              {analytics.access_ratio_pct.toFixed(1)}%
            </p>
            <p className="mt-1 text-xs text-ink-3">
              {analytics.meets_who_target
                ? bn
                  ? "WHO ≥৬০% লক্ষ্যমাত্রা অর্জিত"
                  : "Meets WHO ≥60% target"
                : bn
                ? "WHO ≥৬০% লক্ষ্যমাত্রার নিচে"
                : "Below WHO ≥60% target"}
            </p>
          </div>

          <div className="mac-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-ink-2">
              <span>{bn ? "ওয়াচ + রিজার্ভ চাপ" : "Watch + Reserve Pressure"}</span>
              <AlertTriangle aria-hidden="true" className="h-4 w-4 text-warn-ink" />
            </div>
            <p className="mt-2 text-2xl font-extrabold tabular-nums text-ink">
              {watchReserveStats.count}{" "}
              <span className="text-sm font-semibold text-ink-2">({watchReserveStats.pct}%)</span>
            </p>
            <p className="mt-1 text-xs text-ink-3">
              {bn ? "মোট অ্যান্টিবায়োটিক ডিস্পেন্সের অংশ" : "Share of antibiotic dispenses"}
            </p>
          </div>

          <div className="mac-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-ink-2">
              <span>{bn ? "অ্যান্টিবায়োটিক সাশ্রয় (ভাইরাল)" : "Antibiotics Spared (Viral)"}</span>
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-info-ink" />
            </div>
            <p className="mt-2 text-2xl font-extrabold tabular-nums text-ink">
              {analytics.no_antibiotic_count}
            </p>
            <p className="mt-1 text-xs text-ink-3">
              {bn ? "লক্ষণভিত্তিক চিকিৎসায় অপ্রয়োজনীয় ওষুধ রোধ" : "Viral cases managed without antibiotics"}
            </p>
          </div>

          <div className="mac-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-ink-2">
              <span>{bn ? "অপেক্ষমাণ অনুমোদন ও মজুদ সতর্কতা" : "Pending & Stock Alerts"}</span>
              <AlertTriangle aria-hidden="true" className="h-4 w-4 text-danger-ink" />
            </div>
            <p className="mt-2 text-2xl font-extrabold tabular-nums text-ink">
              {pendingApprovals}{" "}
              <span className="text-xs font-semibold text-ink-2">
                {bn ? "অনুমোদন বাকি" : "pending"}
              </span>
            </p>
            <p className="mt-1 text-xs text-ink-3">
              {bn
                ? `${analytics.expiring_soon_count}টি মেয়াদোত্তীর্ণ-প্রায় · ${analytics.stocked_out_count}টি স্টক শেষ`
                : `${analytics.expiring_soon_count} expiring ≤14d · ${analytics.stocked_out_count} stocked out`}
            </p>
          </div>
        </section>
      )}

      {showOverviewSections && analytics && <KpiGauge analytics={analytics} />}

      {/* TIER BREAKDOWN + SYNDROME/DRUG INSIGHTS */}
      {(showOverviewSections || showSyndromeSections) && (
        <div
          className={`grid gap-5 ${
            activeView === "syndromes" ? "lg:grid-cols-2" : "lg:grid-cols-3"
          }`}
        >
          {showOverviewSections && analytics && (
            <section aria-label={t("analytics.tierBreakdownTitle")} className="mac-card p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-ink">{t("analytics.tierBreakdownTitle")}</h2>
                <span className="text-[11px] font-medium text-ink-3">
                  {bn ? "ফিল্টার করতে ক্লিক করুন" : "Click to filter"}
                </span>
              </div>
              <div className="mt-4 space-y-2">
                {distributionRows.map((row) => {
                  const pct = Math.round((row.count / totalForBars) * 100);
                  const isSelected = tierFilter === row.key;
                  return (
                    <button
                      key={row.key}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() =>
                        setTierFilter((prev) => (prev === row.key ? "ALL" : row.key))
                      }
                      className={`w-full rounded-xl border p-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                        isSelected
                          ? "border-brand/60 bg-brand-soft/45 ring-1 ring-brand/40"
                          : "border-transparent hover:border-line hover:bg-canvas"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <StatusBadge variant={row.key} />
                        <span className="font-semibold tabular-nums text-ink">
                          {row.count} ({pct}%)
                        </span>
                      </div>
                      <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-fill">
                        <div className={`h-full rounded-full ${row.barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {showSyndromeSections && (
            <section aria-label={bn ? "শীর্ষ সিনড্রোমসমূহ" : "Top Syndromes"} className="mac-card p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-ink">
                  {bn ? "শীর্ষ সিনড্রোম ও অ্যাক্সেস বিভাজন" : "Top Syndromes & Access Split"}
                </h2>
                <span className="text-[11px] font-medium text-ink-3">
                  {bn ? "ফিল্টার করতে ক্লিক করুন" : "Click to filter"}
                </span>
              </div>
              {topSyndromes.length === 0 ? (
                <p className="mt-4 text-xs text-ink-2">{t("analytics.noDispenses")}</p>
              ) : (
                <ul className="mt-4 space-y-2">
                  {topSyndromes.map((s) => {
                    const accessPct = Math.round((s.access / s.total) * 100);
                    const isSelected = syndromeFilter === s.code;
                    return (
                      <li key={s.code}>
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            setSyndromeFilter((prev) => (prev === s.code ? null : s.code));
                            if (activeView === "syndromes") {
                              setActiveView("dispenses");
                            }
                          }}
                          className={`w-full rounded-xl border p-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                            isSelected
                              ? "border-brand/60 bg-brand-soft/45 ring-1 ring-brand/40"
                              : "border-transparent hover:border-line hover:bg-canvas"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-medium text-ink">{formatSyndrome(s.code)}</span>
                            <span className="shrink-0 tabular-nums text-ink-2">
                              {s.total} {bn ? "টি কেস" : "cases"}
                            </span>
                          </div>
                          <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-fill">
                            <div className="bg-success" style={{ width: `${accessPct}%` }} />
                            <div
                              className="bg-warn"
                              style={{ width: `${Math.round((s.watchReserve / s.total) * 100)}%` }}
                            />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {showSyndromeSections && (
            <section aria-label={bn ? "শীর্ষ ব্যবহৃত ওষুধ" : "Top Dispensed Regimens"} className="mac-card p-5">
              <h2 className="text-base font-bold text-ink">
                {bn ? "শীর্ষ ব্যবহৃত ওষুধসমূহ" : "Top Dispensed Regimens"}
              </h2>
              {topDrugs.length === 0 ? (
                <p className="mt-4 text-xs text-ink-2">{t("analytics.noDispenses")}</p>
              ) : (
                <ul className="mt-4 space-y-2.5">
                  {topDrugs.map((item) => (
                    <li
                      key={`${item.label}-${item.category}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">{item.label}</p>
                        <p className="text-[11px] tabular-nums text-ink-3">
                          {item.count} {bn ? "বার" : "Rx"} · {item.totalQty} {bn ? "ইউনিট" : "units"}
                        </p>
                      </div>
                      <StatusBadge variant={item.category} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      {/* DISPENSE AUDIT LOG */}
      {showDispenseSection && (
        <section id="dispense-audit-log" aria-label={t("analytics.dispensesLogTitle")} className="mac-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-ink">{t("analytics.dispensesLogTitle")}</h2>
              <p aria-live="polite" className="mt-0.5 text-xs tabular-nums text-ink-3">
                {bn
                  ? `মোট ${dispenses.length}টির মধ্যে ${filteredDispenses.length}টি রেকর্ড দেখানো হচ্ছে`
                  : `Showing ${filteredDispenses.length} of ${dispenses.length} clinic records`}
              </p>
            </div>

            <div>
              <label htmlFor="analytics-search" className="sr-only">
                {bn ? "খুঁজুন" : "Search"}
              </label>
              <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-ink-3" />
                <input
                  id="analytics-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={bn ? "সিনড্রোম বা ওষুধ খুঁজুন..." : "Search syndrome or drug..."}
                  className="min-h-9 w-full min-w-[210px] rounded-lg border border-line bg-surface pr-3 pl-8 text-xs text-ink placeholder:text-ink-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand sm:w-64"
                />
              </div>
            </div>
          </div>

          {/* FACETED FILTER PILLS */}
          <div className="mt-4 space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("dashboard.filterTier")}>
              <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-ink-2">
                <Filter aria-hidden="true" className="h-3.5 w-3.5" />
                {t("dashboard.filterTier")}:
              </span>
              {tierFilterOptions.map((opt) => {
                const isActive = tierFilter === opt.value;
                const count = tierCounts[opt.value] ?? 0;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setTierFilter(opt.value)}
                    className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                      isActive
                        ? "border-brand bg-brand text-white"
                        : "border-line bg-surface text-ink-2 hover:border-brand/40 hover:text-ink"
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[11px] tabular-nums ${
                        isActive ? "bg-white/20 text-white" : "bg-fill text-ink-2"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("dashboard.colStatus")}>
              <span className="mr-1 text-xs font-semibold text-ink-2">{t("dashboard.colStatus")}:</span>
              {statusFilterOptions.map((opt) => {
                const isActive = statusFilter === opt.value;
                const count = statusCounts[opt.value] ?? 0;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setStatusFilter(opt.value)}
                    className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                      isActive
                        ? "border-brand bg-brand text-white"
                        : "border-line bg-surface text-ink-2 hover:border-brand/40 hover:text-ink"
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[11px] tabular-nums ${
                        isActive ? "bg-white/20 text-white" : "bg-fill text-ink-2"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* ACTIVE CROSS-FILTER PILLS */}
            {hasActiveFilters && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand/25 bg-brand-soft/40 px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink">
                  {bn ? "সক্রিয় ফিল্টার:" : "Active filters:"}
                </span>
                {syndromeFilter && (
                  <button
                    type="button"
                    onClick={() => setSyndromeFilter(null)}
                    aria-label={
                      bn
                        ? `সিনড্রোম ফিল্টার সরান: ${formatSyndrome(syndromeFilter)}`
                        : `Remove syndrome filter: ${formatSyndrome(syndromeFilter)}`
                    }
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border border-brand/40 bg-surface px-2.5 py-0.5 text-xs font-semibold text-brand-ink hover:border-brand focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
                  >
                    <span>
                      {bn ? "সিনড্রোম:" : "Syndrome:"} {formatSyndrome(syndromeFilter)}
                    </span>
                    <X aria-hidden="true" className="h-3 w-3" />
                  </button>
                )}
                {tierFilter !== "ALL" && (
                  <button
                    type="button"
                    onClick={() => setTierFilter("ALL")}
                    aria-label={
                      bn ? `টিয়ার ফিল্টার সরান: ${t(`aware.${tierFilter}`)}` : `Remove tier filter: ${t(`aware.${tierFilter}`)}`
                    }
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border border-brand/40 bg-surface px-2.5 py-0.5 text-xs font-semibold text-brand-ink hover:border-brand focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
                  >
                    <span>
                      {t("dashboard.colTier")}: {t(`aware.${tierFilter}`)}
                    </span>
                    <X aria-hidden="true" className="h-3 w-3" />
                  </button>
                )}
                {statusFilter !== "ALL" && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter("ALL")}
                    aria-label={
                      bn ? `অবস্থা ফিল্টার সরান: ${statusFilter}` : `Remove status filter: ${statusFilter}`
                    }
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border border-brand/40 bg-surface px-2.5 py-0.5 text-xs font-semibold text-brand-ink hover:border-brand focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
                  >
                    <span>
                      {t("dashboard.colStatus")}: {statusFilter}
                    </span>
                    <X aria-hidden="true" className="h-3 w-3" />
                  </button>
                )}
                {searchQuery.trim() !== "" && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label={bn ? "অনুসন্ধান মুছুন" : "Clear search query"}
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border border-brand/40 bg-surface px-2.5 py-0.5 text-xs font-semibold text-brand-ink hover:border-brand focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
                  >
                    <span>
                      {bn ? "খুঁজুন:" : "Search:"} &ldquo;{searchQuery.trim()}&rdquo;
                    </span>
                    <X aria-hidden="true" className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="ml-auto inline-flex min-h-7 items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-white transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
                >
                  <X aria-hidden="true" className="h-3 w-3" />
                  {bn ? "সব মুছুন" : "Clear all"}
                </button>
              </div>
            )}
          </div>

          <div className="mt-4 overflow-x-auto">
            {filteredDispenses.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas p-4">
                <p className="text-sm text-ink-2">{t("analytics.noDispenses")}</p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="min-h-9 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-brand-ink hover:border-brand"
                  >
                    {bn ? "ফিল্টার রিসেট করুন" : "Reset filters"}
                  </button>
                )}
              </div>
            ) : (
              <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-canvas text-ink-2">
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      {t("dashboard.colSyndrome")}
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      {t("dashboard.colDrugLot")}
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      {t("dashboard.colTier")}
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      {t("dashboard.colQty")}
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      {t("dashboard.colStatus")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE6E9]">
                  {filteredDispenses.map((d) => (
                    <tr key={d.id} className="hover:bg-canvas">
                      <td className="px-3 py-2.5 font-medium text-ink">
                        {formatSyndrome(d.syndrome_code)}
                      </td>
                      <td className="px-3 py-2.5 text-ink-2">
                        {d.generic_name ?? d.drug_code ?? "Symptomatic"}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge variant={d.aware_category} />
                      </td>
                      <td className="px-3 py-2.5 font-semibold tabular-nums text-ink">{d.qty}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge variant={d.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  const { t } = useI18n();
  return (
    <AuthGuard pageTitle={t("analytics.title")}>
      {(user) => <AnalyticsContent user={user} />}
    </AuthGuard>
  );
}
