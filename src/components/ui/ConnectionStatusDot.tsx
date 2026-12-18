import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { EASE_SETTLE, MOTION_DURATION } from './motionSystem';

export type ConnectionVisualStatus =
  | 'connected'
  | 'disconnected'
  | 'unconfigured'
  | 'configured'
  | 'untested'
  | 'running'
  | 'loading';

interface ConnectionStatusDotProps {
  status: ConnectionVisualStatus;
  sizeClass?: string;
}

const DOT_HEX: Record<ConnectionVisualStatus, string> = {
  connected: '#4ADE80',
  running: '#FF7A1A',
  loading: '#8B78E6',
  disconnected: '#EF4444',
  unconfigured: '#F59E0B',
  configured: '#60A5FA',
  untested: '#737373',
};

export const ConnectionStatusDot: React.FC<ConnectionStatusDotProps> = ({
  status,
  sizeClass = 'w-2 h-2',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isAnimatedLive = status === 'running' || status === 'loading';
  const hex = DOT_HEX[status];

  return (
    <span className={`relative inline-flex items-center justify-center ${sizeClass} shrink-0`}>
      {isAnimatedLive && !prefersReducedMotion && (
        <motion.span
          aria-hidden="true"
          animate={{ scale: [1, 1.95, 1], opacity: [0.65, 0, 0.65] }}
          transition={{
            duration: status === 'running' ? 1.25 : 1.75,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
          style={{ backgroundColor: hex }}
          className="absolute inset-0 rounded-full"
        />
      )}
      <motion.span
        key={status}
        initial={prefersReducedMotion ? false : { scale: 0.72, opacity: 0.8 }}
        animate={{ backgroundColor: hex, scale: 1, opacity: 1 }}
        transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
        className={`relative rounded-full ${sizeClass}`}
      />
    </span>
  );
};
