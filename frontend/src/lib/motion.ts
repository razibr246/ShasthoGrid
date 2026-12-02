"use client";

import { useReducedMotion, type Transition, type Variants } from "framer-motion";

/**
 * Centralized motion tokens for ShasthoGrid.
 * Calm, deliberate clinical choreography with automatic reduced-motion fallbacks.
 */

export const EASE_CLINICAL = [0.2, 0.8, 0.2, 1] as const;

export const TRANSITION_INSTANT: Transition = {
  duration: 0,
};

export const SPRING_PILL: Transition = {
  type: "spring",
  stiffness: 460,
  damping: 36,
  mass: 0.8,
};

export const SPRING_CARD: Transition = {
  type: "spring",
  stiffness: 360,
  damping: 32,
  mass: 0.9,
};

export const SPRING_GENTLE: Transition = {
  type: "spring",
  stiffness: 280,
  damping: 30,
};

export const VIEWPORT_ONCE = {
  once: true,
  amount: 0.15,
} as const;

export function staggerContainer(staggerChildren = 0.05, delayChildren = 0.02): Variants {
  return {
    hidden: {},
    visible: {
      transition: {
        staggerChildren,
        delayChildren,
      },
    },
  };
}

export function fadeInUpVariants(reduced = false): Variants {
  if (reduced) {
    return {
      hidden: { opacity: 1, y: 0 },
      visible: { opacity: 1, y: 0, transition: TRANSITION_INSTANT },
    };
  }
  return {
    hidden: { opacity: 0, y: 10 },
    visible: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.28, ease: EASE_CLINICAL },
    },
  };
}

export function useClinicalMotion() {
  const prefersReduced = Boolean(useReducedMotion());
  return {
    reduced: prefersReduced,
    pillTransition: prefersReduced ? TRANSITION_INSTANT : SPRING_PILL,
    cardTransition: prefersReduced ? TRANSITION_INSTANT : SPRING_CARD,
    gentleTransition: prefersReduced ? TRANSITION_INSTANT : SPRING_GENTLE,
  };
}
