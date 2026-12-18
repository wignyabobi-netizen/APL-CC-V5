import React from 'react';

interface ClaudeLogoProps {
  className?: string;
  size?: number;
}

/**
 * Static 2D orange Claude starburst emblem. Intentionally non-animated and flat.
 */
export const ClaudeLogo: React.FC<ClaudeLogoProps> = ({ className = '', size = 16 }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <path
        d="M12 2.2L13.15 8.15L17.4 3.85L14.95 9.4L20.8 8.05L15.75 11.4L21.7 13.15L15.65 13.55L19.6 18.1L14.2 15.2L15.1 21.15L12 15.95L8.9 21.15L9.8 15.2L4.4 18.1L8.35 13.55L2.3 13.15L8.25 11.4L3.2 8.05L9.05 9.4L6.6 3.85L10.85 8.15L12 2.2Z"
        fill="#FF7A1A"
      />
    </svg>
  );
};
