"use client";

import React, { useId, useRef } from "react";
import { motion } from "framer-motion";
import { useClinicalMotion } from "@/lib/motion";

export interface SegmentedTabItem<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  badge?: React.ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
}

export interface SegmentedTabsProps<T extends string = string> {
  items: ReadonlyArray<SegmentedTabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  /** "tabs" renders role="tablist"/role="tab" with arrow-key navigation; "group" renders role="group"/aria-pressed. */
  mode?: "tabs" | "group";
  size?: "sm" | "md";
  fullWidth?: boolean;
  layoutId?: string;
  className?: string;
}

export function SegmentedTabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  mode = "tabs",
  size = "md",
  fullWidth = false,
  layoutId,
  className = "",
}: SegmentedTabsProps<T>) {
  const autoId = useId();
  const pillLayoutId = layoutId ?? `sg-segmented-pill-${autoId}`;
  const { reduced, pillTransition } = useClinicalMotion();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (mode !== "tabs") return;

    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx !== -1);
    if (enabledIndices.length === 0) return;

    const currentPos = enabledIndices.indexOf(index);
    let nextIndex: number | null = null;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      nextIndex = enabledIndices[(currentPos + 1) % enabledIndices.length];
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      nextIndex = enabledIndices[(currentPos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (event.key === "Home") {
      event.preventDefault();
      nextIndex = enabledIndices[0];
    } else if (event.key === "End") {
      event.preventDefault();
      nextIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIndex !== null) {
      const targetItem = items[nextIndex];
      buttonRefs.current[nextIndex]?.focus();
      if (targetItem && !targetItem.disabled) {
        onChange(targetItem.value);
      }
    }
  };

  const sizeClasses =
    size === "sm"
      ? "min-h-9 px-3 py-1.5 text-xs"
      : "min-h-10 px-3.5 py-2 text-sm";

  return (
    <div
      role={mode === "tabs" ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={`segmented relative inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-line/70 bg-fill/80 p-1 backdrop-blur-md ${
        fullWidth ? "w-full" : ""
      } ${className}`}
    >
      {items.map((item, index) => {
        const isActive = item.value === value;
        const Icon = item.icon;
        return (
          <button
            key={item.value}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            disabled={item.disabled}
            role={mode === "tabs" ? "tab" : undefined}
            aria-selected={mode === "tabs" ? isActive : undefined}
            aria-pressed={mode === "group" ? isActive : undefined}
            aria-label={item.ariaLabel}
            tabIndex={mode === "tabs" ? (isActive ? 0 : -1) : 0}
            onClick={() => !item.disabled && onChange(item.value)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 ${sizeClasses} ${
              fullWidth ? "flex-1" : ""
            } ${
              isActive
                ? "text-brand-ink"
                : "text-ink-2 hover:text-ink"
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={reduced ? undefined : pillLayoutId}
                transition={pillTransition}
                aria-hidden="true"
                className="absolute inset-0 -z-10 rounded-xl bg-surface shadow-[0_2px_8px_rgb(10_30_40/0.1),inset_0_1px_0_rgb(255_255_255/0.85)] ring-1 ring-black/[0.04] dark:ring-white/10"
              />
            )}
            {Icon && (
              <Icon
                aria-hidden="true"
                className={`h-4 w-4 shrink-0 ${isActive ? "text-brand-ink" : "text-ink-3"}`}
              />
            )}
            <span>{item.label}</span>
            {item.badge && <span className="shrink-0">{item.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}
