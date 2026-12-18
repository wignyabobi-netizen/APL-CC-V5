import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check } from 'lucide-react';
import { EASE_SETTLE, MOTION_DURATION, SPRING_TACTILE } from './motionSystem';

interface MotionToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  accent?: 'orange' | 'teal' | 'violet';
  disabled?: boolean;
  ariaLabel?: string;
}

const TRACK_COLORS = {
  orange: '#FF7A1A',
  teal: '#20B8A8',
  violet: '#8B78E6',
};

export const MotionToggle: React.FC<MotionToggleProps> = ({
  checked,
  onChange,
  accent = 'orange',
  disabled = false,
  ariaLabel,
}) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      style={{
        backgroundColor: checked ? TRACK_COLORS[accent] : '#262630',
      }}
      className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-white/10 p-0.5 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A1A] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
    >
      <motion.span
        layout={false}
        animate={{ x: checked ? 16 : 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.01 }
            : SPRING_TACTILE
        }
        className="inline-block h-3.5 w-3.5 rounded-full bg-[#F2F2F5] shadow-sm"
      />
    </button>
  );
};

interface MotionCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  accent?: 'orange' | 'teal' | 'violet';
  disabled?: boolean;
  ariaLabel?: string;
}

export const MotionCheckbox: React.FC<MotionCheckboxProps> = ({
  checked,
  onChange,
  accent = 'teal',
  disabled = false,
  ariaLabel,
}) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      whileTap={prefersReducedMotion || disabled ? undefined : { scale: 0.92 }}
      onClick={() => !disabled && onChange(!checked)}
      style={{
        backgroundColor: checked ? TRACK_COLORS[accent] : '#0B0B0D',
        borderColor: checked ? TRACK_COLORS[accent] : '#383846',
      }}
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#20B8A8] cursor-pointer disabled:opacity-50"
    >
      <motion.span
        initial={false}
        animate={
          checked
            ? { scale: 1, opacity: 1 }
            : { scale: 0.5, opacity: 0 }
        }
        transition={{
          duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
          ease: EASE_SETTLE,
        }}
        className="inline-flex items-center justify-center text-[#0B0B0D]"
      >
        <Check className="w-3 h-3 stroke-[3]" />
      </motion.span>
    </motion.button>
  );
};
