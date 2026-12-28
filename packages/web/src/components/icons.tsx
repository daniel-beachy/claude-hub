import type { ReactNode } from "react";

function Icon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      {children}
    </svg>
  );
}

export const SearchIcon = () => (
  <Icon>
    <circle cx="8.8" cy="8.8" r="5.3" />
    <path d="M12.8 12.8 17 17" />
  </Icon>
);
export const LoopIcon = () => (
  <Icon>
    <path d="M15.6 7.2A6.5 6.5 0 1 0 16.5 10" />
    <path d="M16.3 3.6v3.8h-3.8" />
  </Icon>
);
export const ChartIcon = () => (
  <Icon>
    <path d="M3 17h14M5.5 14v-3.5M10 14V4.5M14.5 14V8" />
  </Icon>
);
export const ImportIcon = () => (
  <Icon>
    <path d="M10 3v9M6.5 8.8 10 12.3l3.5-3.5M3.5 13v3.5h13V13" />
  </Icon>
);
export const SunIcon = () => (
  <Icon>
    <circle cx="10" cy="10" r="3.2" />
    <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />
  </Icon>
);
export const MoonIcon = () => (
  <Icon>
    <path d="M16.5 11.8A7 7 0 0 1 8.2 3.5a7 7 0 1 0 8.3 8.3z" />
  </Icon>
);
export const SetupIcon = () => (
  <Icon>
    <path d="M4 6h7M15 6h1M4 14h1M9 14h7" />
    <circle cx="13" cy="6" r="2" />
    <circle cx="7" cy="14" r="2" />
  </Icon>
);
export const LinkOutIcon = () => (
  <Icon size={14}>
    <path d="M8 4.5H4.5v11h11V12M11.5 4.5h4v4M15 5l-6 6" />
  </Icon>
);
export const ClipIcon = () => (
  <Icon size={14}>
    <path d="m15.5 9.5-5.6 5.6a3.4 3.4 0 0 1-4.8-4.8l6-6a2.2 2.2 0 0 1 3.2 3.2l-5.9 5.9a1 1 0 0 1-1.5-1.5l5.3-5.3" />
  </Icon>
);
export const UpIcon = () => (
  <Icon size={16}>
    <path d="m5 12.5 5-5 5 5" />
  </Icon>
);
export const DownIcon = () => (
  <Icon size={16}>
    <path d="m5 7.5 5 5 5-5" />
  </Icon>
);
export const CloseIcon = () => (
  <Icon size={16}>
    <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
  </Icon>
);
