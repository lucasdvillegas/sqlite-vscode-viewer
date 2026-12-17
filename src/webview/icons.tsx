import type { ReactNode } from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

function Svg({
  size = 16,
  className,
  children,
  fill = 'none',
}: IconProps & { children: ReactNode; fill?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={fill}
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function DatabaseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <ellipse cx="8" cy="3.6" rx="5" ry="2" />
      <path d="M3 3.6v4.2c0 1.1 2.24 2 5 2s5-.9 5-2V3.6" />
      <path d="M3 7.8v4.2c0 1.1 2.24 2 5 2s5-.9 5-2V7.8" />
    </Svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13.2 8a5.2 5.2 0 1 1-1.53-3.68" />
      <path d="M13.2 2.9v3.1h-3.1" />
    </Svg>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <Svg {...props} fill="currentColor">
      <path d="M5 3.4 12.2 8 5 12.6V3.4Z" stroke="none" />
    </Svg>
  );
}

export function TableIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.2" />
      <path d="M2.2 6.2h11.6M2.2 9.6h11.6M6.3 6.2v7M10 6.2v7" />
    </Svg>
  );
}

export function ViewIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M1.6 8s2.4-4.2 6.4-4.2S14.4 8 14.4 8s-2.4 4.2-6.4 4.2S1.6 8 1.6 8Z" />
      <circle cx="8" cy="8" r="1.8" />
    </Svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9.8 3.5 5.3 8l4.5 4.5" />
    </Svg>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.2 3.5 10.7 8l-4.5 4.5" />
    </Svg>
  );
}

export function WarningIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.2 14.2 13H1.8L8 2.2Z" />
      <path d="M8 6.1v3.2" />
      <circle cx="8" cy="11.1" r="0.45" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function ErrorIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.8" />
      <path d="m6 6 4 4M10 6l-4 4" />
    </Svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m4 4 8 8M12 4l-8 8" />
    </Svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 3v10M3 8h10" />
    </Svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.8 4.5h10.4" />
      <path d="M6 4.5V3.1h4v1.4" />
      <path d="M4.2 4.5l.6 8.2c.05.65.6 1.15 1.25 1.15h3.9c.65 0 1.2-.5 1.25-1.15l.6-8.2" />
      <path d="M6.6 7v4.2M9.4 7v4.2" />
    </Svg>
  );
}

export function UndoIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.2 3.2 2.4 6l2.8 2.8" />
      <path d="M2.6 6h6.4a3.6 3.6 0 0 1 0 7.2H6.5" />
    </Svg>
  );
}

export function RedoIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10.8 3.2 13.6 6l-2.8 2.8" />
      <path d="M13.4 6H7a3.6 3.6 0 0 0 0 7.2h2.5" />
    </Svg>
  );
}

export function SaveIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.6 2.8h8.8l2 2v8.4H2.6V2.8Z" />
      <path d="M4.8 2.8v3.2h5V2.8" />
      <path d="M4.8 13.2V9h6.4v4.2" />
    </Svg>
  );
}

export function DiscardIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.8 3.2 5.2 5.6 2.8 8" />
      <path d="M13.4 8a5.4 5.4 0 0 0-9.2-3.9L2.8 5.6" />
      <path d="M13.4 8a5.4 5.4 0 0 1-9.2 3.9" />
    </Svg>
  );
}

export function SuccessIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.8" />
      <path d="m5.2 8.2 1.9 1.9 3.7-4" />
    </Svg>
  );
}
