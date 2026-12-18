import React, { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { getDictionary, useAppLanguage } from '../../i18n';
import { EASE_SETTLE, MOTION_DURATION, SPRING_TACTILE } from './motionSystem';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: string;
  maxWidthClass?: string;
  closeAriaLabel?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-md',
  closeAriaLabel,
  children,
  footer,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const language = useAppLanguage();
  const resolvedCloseAria = closeAriaLabel || getDictionary(language).common.closeModalAria;

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
        >
          <motion.div
            key="modal-content"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.base, ease: EASE_SETTLE }}
            className={`w-full min-w-0 max-h-[calc(100dvh-2rem)] flex flex-col ${maxWidthClass} bg-[#141418] border border-[#262630] rounded-lg shadow-2xl overflow-hidden`}
          >
            <div className="px-5 py-3.5 border-b border-[#262630] flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#F2F2F5]">{title}</h3>
                {subtitle && (
                  <p className="text-[11px] text-[#9C9CA8] mt-0.5">{subtitle}</p>
                )}
              </div>
              <motion.button
                type="button"
                whileHover={prefersReducedMotion ? undefined : { scale: 1.08 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                transition={SPRING_TACTILE}
                onClick={onClose}
                aria-label={resolvedCloseAria}
                className="p-1 rounded text-[#6E6E7C] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A]"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>
            <div className="p-5 flex-1 min-h-0 overflow-y-auto">{children}</div>
            {footer && (
              <div className="px-5 py-3 bg-[#101014] border-t border-[#262630] flex flex-wrap items-center justify-end gap-2 shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
