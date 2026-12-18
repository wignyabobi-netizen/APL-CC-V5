import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { EASE_SETTLE, MOTION_DURATION } from './motionSystem';

interface StudioTooltipProps {
  content: React.ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'center' | 'right' | 'left';
  children: React.ReactElement;
  className?: string;
}

const TOOLTIP_GAP_PX = 6;
const VIEWPORT_MARGIN_PX = 8;
const TOOLTIP_HOVER_DELAY_MS = 140;

export const StudioTooltip: React.FC<StudioTooltipProps> = ({
  content,
  side = 'bottom',
  align = 'center',
  children,
  className = '',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const openTimerRef = useRef<number | null>(null);

  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  }, []);

  const scheduleOpen = useCallback(() => {
    clearOpenTimer();
    if (typeof window === 'undefined') {
      setOpen(true);
      return;
    }
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      setOpen(true);
    }, TOOLTIP_HOVER_DELAY_MS);
  }, [clearOpenTimer]);

  const closeImmediately = useCallback(() => {
    clearOpenTimer();
    setOpen(false);
  }, [clearOpenTimer]);

  useEffect(() => clearOpenTimer, [clearOpenTimer]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setOpen(false);
      return;
    }
    if (
      rect.bottom < 0 ||
      rect.top > window.innerHeight ||
      rect.right < 0 ||
      rect.left > window.innerWidth
    ) {
      setOpen(false);
      return;
    }

    const tipRect = tooltipRef.current?.getBoundingClientRect();
    const tipW = tipRect && tipRect.width > 0 ? tipRect.width : 120;
    const tipH = tipRect && tipRect.height > 0 ? tipRect.height : 26;

    let top = 0;
    let left = 0;

    if (side === 'right') {
      left = rect.right + TOOLTIP_GAP_PX;
      top = rect.top + rect.height / 2 - tipH / 2;
    } else if (side === 'left') {
      left = rect.left - tipW - TOOLTIP_GAP_PX;
      top = rect.top + rect.height / 2 - tipH / 2;
    } else {
      top =
        side === 'top'
          ? rect.top - tipH - TOOLTIP_GAP_PX
          : rect.bottom + TOOLTIP_GAP_PX;
      if (align === 'right') {
        left = rect.right - tipW;
      } else if (align === 'left') {
        left = rect.left;
      } else {
        left = rect.left + rect.width / 2 - tipW / 2;
      }
    }

    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - tipW - VIEWPORT_MARGIN_PX);
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - tipH - VIEWPORT_MARGIN_PX);
    setCoords({
      left: Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(maxLeft, left))),
      top: Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(maxTop, top))),
    });
  }, [align, side]);

  useLayoutEffect(() => {
    if (!open || !content || typeof window === 'undefined') {
      setCoords(null);
      return;
    }
    updatePosition();
    const rafId = window.requestAnimationFrame(updatePosition);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeImmediately();
    };
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [closeImmediately, content, open, updatePosition]);

  const xEnter = side === 'right' ? -3 : side === 'left' ? 3 : 0;
  const yEnter = side === 'top' ? 3 : side === 'bottom' ? -3 : 0;
  const displayClass = className.includes('w-full') ? 'flex' : 'inline-flex';
  const showPortal = open && Boolean(content) && typeof document !== 'undefined';

  return (
    <div
      ref={triggerRef}
      className={`relative ${displayClass} ${className}`}
      onMouseEnter={scheduleOpen}
      onMouseLeave={closeImmediately}
      onPointerDown={closeImmediately}
      onFocus={() => {
        clearOpenTimer();
        setOpen(true);
      }}
      onBlur={closeImmediately}
    >
      {children}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {showPortal && (
              <motion.div
                ref={tooltipRef}
                role="tooltip"
                initial={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: xEnter, y: yEnter, scale: 0.96 }
                }
                animate={{ opacity: coords ? 1 : 0, x: 0, y: 0, scale: 1 }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: xEnter, y: yEnter, scale: 0.96 }
                }
                transition={{
                  duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
                  ease: EASE_SETTLE,
                }}
                style={{
                  position: 'fixed',
                  top: coords ? `${coords.top}px` : '-9999px',
                  left: coords ? `${coords.left}px` : '-9999px',
                }}
                className="pointer-events-none z-[90] px-2.5 py-1.5 rounded-md bg-[#1B1B22] border border-[#2E2E3B] shadow-xl text-[11px] leading-snug text-[#F2F2F5] whitespace-nowrap max-w-[280px] truncate"
              >
                {content}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
};
