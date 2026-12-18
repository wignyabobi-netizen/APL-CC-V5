import React from 'react';
import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import { Loader2, Check, AlertCircle } from 'lucide-react';
import { getDictionary, useAppLanguage } from '../../i18n';
import { EASE_SETTLE, MOTION_DURATION, SPRING_TACTILE } from './motionSystem';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'teal' | 'violet';
export type AsyncButtonState = 'idle' | 'loading' | 'success' | 'error';

interface MotionButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  asyncState?: AsyncButtonState;
  idleLabel?: string;
  loadingLabel?: string;
  successLabel?: string;
  errorLabel?: string;
  children?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#FF7A1A] hover:bg-[#FF8E3D] active:bg-[#E8690D] text-[#0B0B0D] font-semibold border border-transparent shadow-sm',
  secondary:
    'bg-[#1B1B22] hover:bg-[#25252F] active:bg-[#2D2D39] text-[#F2F2F5] font-medium border border-[#262630] hover:border-[#343444]',
  teal:
    'bg-[#20B8A8]/15 hover:bg-[#20B8A8]/25 active:bg-[#20B8A8]/30 text-[#5CE0D2] font-medium border border-[#20B8A8]/40 hover:border-[#20B8A8]/65',
  violet:
    'bg-[#8B78E6]/15 hover:bg-[#8B78E6]/25 active:bg-[#8B78E6]/30 text-[#B4A7F5] font-medium border border-[#8B78E6]/40 hover:border-[#8B78E6]/65',
  danger:
    'bg-[#3A1919] hover:bg-[#4E2020] active:bg-[#5E2626] text-[#FCA5A5] font-semibold border border-[#6E2A2A] hover:border-[#8A3535]',
  ghost:
    'bg-transparent hover:bg-[#1B1B22] active:bg-[#23232C] text-[#9C9CA8] hover:text-[#F2F2F5] font-medium border border-transparent',
};

export const MotionButton: React.FC<MotionButtonProps> = ({
  variant = 'secondary',
  asyncState,
  idleLabel,
  loadingLabel,
  successLabel,
  errorLabel,
  className = '',
  disabled,
  children,
  ...rest
}) => {
  const prefersReducedMotion = useReducedMotion();
  const language = useAppLanguage();
  const dict = getDictionary(language);
  const resolvedLoadingLabel = loadingLabel ?? dict.common.checking;
  const resolvedSuccessLabel = successLabel ?? dict.common.connected;
  const resolvedErrorLabel = errorLabel ?? dict.common.failed;
  const isLoading = asyncState === 'loading';
  const isDisabled = Boolean(disabled || isLoading);
  const resolvedVariantClass =
    variant === 'primary' && asyncState === 'success'
      ? 'bg-[#20B8A8] hover:bg-[#20B8A8] text-[#0B0B0D] font-semibold border border-transparent shadow-sm'
      : variant === 'primary' && asyncState === 'error'
        ? 'bg-[#3A1919] hover:bg-[#3A1919] text-[#FCA5A5] font-semibold border border-[#6E2A2A]'
        : VARIANT_CLASSES[variant];
  const successTextClass = variant === 'primary' ? 'text-[#0B0B0D]' : 'text-[#5CE0D2]';

  return (
    <motion.button
      whileHover={prefersReducedMotion || isDisabled ? undefined : { scale: 1.016 }}
      whileTap={prefersReducedMotion || isDisabled ? undefined : { scale: 0.975 }}
      transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_TACTILE}
      disabled={isDisabled}
      className={`px-3 py-1.5 rounded-md text-xs inline-flex items-center justify-center gap-1.5 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A1A]/70 disabled:opacity-50 disabled:cursor-not-allowed ${resolvedVariantClass} ${className}`}
      {...rest}
    >
      {asyncState ? (
        <AnimatePresence mode="wait" initial={false}>
          {asyncState === 'loading' ? (
            <motion.span
              key="loading"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro, ease: EASE_SETTLE }}
              className="inline-flex items-center gap-1.5"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{resolvedLoadingLabel}</span>
            </motion.span>
          ) : asyncState === 'success' ? (
            <motion.span
              key="success"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
              className={`inline-flex items-center gap-1.5 ${successTextClass}`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>{resolvedSuccessLabel}</span>
            </motion.span>
          ) : asyncState === 'error' ? (
            <motion.span
              key="error"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro, ease: EASE_SETTLE }}
              className="inline-flex items-center gap-1.5 text-[#FCA5A5]"
            >
              <AlertCircle className="w-3.5 h-3.5" />
              <span>{resolvedErrorLabel}</span>
            </motion.span>
          ) : (
            <motion.span
              key="idle"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro }}
              className="inline-flex items-center gap-1.5"
            >
              {children || idleLabel}
            </motion.span>
          )}
        </AnimatePresence>
      ) : (
        children
      )}
    </motion.button>
  );
};
