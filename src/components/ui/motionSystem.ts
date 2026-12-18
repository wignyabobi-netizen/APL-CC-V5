import type { Transition } from 'motion/react';

/**
 * Shared Motion System for APL-CC Desktop Studio
 *
 * Principles:
 * - Fast, crisp, settling desktop motion (100-220ms)
 * - Compositor-only properties (transform, opacity, SVG pathLength)
 * - Never interpolate stepped graph node dragging or canvas panning
 * - Respects prefers-reduced-motion everywhere
 */

export const MOTION_DURATION = {
  micro: 0.11,
  fast: 0.14,
  base: 0.18,
  panel: 0.2,
  edgeDraw: 0.28,
} as const;

export const EASE_SETTLE: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const EASE_STANDARD: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SPRING_TACTILE: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 32,
  mass: 0.8,
};

export const SPRING_PANEL: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
  mass: 0.9,
};

export function getTransition(
  reduced: boolean | null,
  duration: number = MOTION_DURATION.fast,
  ease: [number, number, number, number] = EASE_SETTLE
): Transition {
  if (reduced) {
    return { duration: 0.01 };
  }
  return { duration, ease };
}

export function getPopoverMotion(reduced: boolean | null, yOffset = -4) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.01 },
    };
  }
  return {
    initial: { opacity: 0, y: yOffset, scale: 0.97 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: yOffset, scale: 0.97 },
    transition: { duration: MOTION_DURATION.fast, ease: EASE_SETTLE },
  };
}

export function getViewMotion(reduced: boolean | null) {
  if (reduced) {
    return {
      initial: { opacity: 1 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.01 },
    };
  }
  return {
    initial: { opacity: 0, y: 5 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -4 },
    transition: { duration: MOTION_DURATION.fast, ease: EASE_SETTLE },
  };
}

export function getListItemMotion(reduced: boolean | null, index = 0) {
  if (reduced) {
    return {
      initial: { opacity: 1 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.01 },
    };
  }
  return {
    initial: { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -4 },
    transition: {
      duration: MOTION_DURATION.base,
      delay: Math.min(index, 6) * 0.025,
      ease: EASE_SETTLE,
    },
  };
}

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export function getBannerMotion(reduced: boolean | null) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.01 },
    };
  }
  return {
    initial: { opacity: 0, y: -4 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -4 },
    transition: { duration: MOTION_DURATION.fast, ease: EASE_SETTLE },
  };
}

export function getEmptyStateMotion(reduced: boolean | null) {
  if (reduced) {
    return {
      initial: { opacity: 1 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.01 },
    };
  }
  return {
    initial: { opacity: 0, y: 8, scale: 0.985 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: -4, scale: 0.99 },
    transition: { duration: MOTION_DURATION.base, ease: EASE_SETTLE },
  };
}

export function getStatusSwapMotion(reduced: boolean | null) {
  if (reduced) {
    return {
      initial: { opacity: 1 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: 0.01 },
    };
  }
  return {
    initial: { opacity: 0, y: 3, scale: 0.97 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: -3, scale: 0.97 },
    transition: { duration: MOTION_DURATION.micro, ease: EASE_SETTLE },
  };
}
