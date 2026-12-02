/**
 * LitheOS icon set: simple line icons drawn in currentColor, 24x24 grid.
 * Add new icons here so every surface and app uses the same ones.
 */
import type { SVGProps } from 'react';

export type IconProps = SVGProps<SVGSVGElement> & { size?: number };

const base = ({ size = 24, ...rest }: IconProps) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...rest,
});

export const GridIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="4" y="4" width="6" height="6" rx="1.5" />
    <rect x="14" y="4" width="6" height="6" rx="1.5" />
    <rect x="4" y="14" width="6" height="6" rx="1.5" />
    <rect x="14" y="14" width="6" height="6" rx="1.5" />
  </svg>
);

export const InfoIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5" />
    <path d="M12 7.6v.1" />
  </svg>
);

/** The LitheOS mark: a rounded square with a leaf-like cut. */
export const LogoIcon = (p: IconProps) => (
  <svg {...base(p)} fill="currentColor" stroke="none">
    <path d="M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Zm9.2 4.2C11 7.4 7.6 10.6 7.4 16.8c4.6-.3 8.6-3.4 8.8-9.6Z" fillRule="evenodd" />
  </svg>
);

/** Number of lit Wi-Fi bars (0-3) for a signal strength 0-100. */
export const wifiLevel = (strength: number): number =>
  strength > 66 ? 3 : strength > 33 ? 2 : strength > 0 ? 1 : 0;

/** Wi-Fi with 0-3 lit bars (unlit bars are faint). */
export const WifiIcon = ({ level = 3, ...p }: IconProps & { level?: number }) => (
  <svg {...base(p)}>
    <path d="M2.5 9a14 14 0 0 1 19 0" opacity={level >= 3 ? 1 : 0.3} />
    <path d="M5.5 12.3a9.5 9.5 0 0 1 13 0" opacity={level >= 2 ? 1 : 0.3} />
    <path d="M8.6 15.5a5 5 0 0 1 6.8 0" opacity={level >= 1 ? 1 : 0.3} />
    <circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none" />
  </svg>
);

export const WifiOffIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M2.5 9a14 14 0 0 1 19 0" opacity={0.3} />
    <path d="M5.5 12.3a9.5 9.5 0 0 1 13 0" opacity={0.3} />
    <path d="M8.6 15.5a5 5 0 0 1 6.8 0" opacity={0.3} />
    <circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none" opacity={0.3} />
    <path d="M4 3.5 20 20" />
  </svg>
);

export const EthernetIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="4" y="5" width="16" height="11" rx="2" />
    <path d="M8 16v3h8v-3" />
    <path d="M8 9v3M11 9v3M13 9v3M16 9v3" />
  </svg>
);

export const BluetoothIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="m7 7.5 10 9-5 4.5V3l5 4.5-10 9" />
  </svg>
);

export const SpeakerIcon = ({ level = 3, ...p }: IconProps & { level?: number }) => (
  <svg {...base(p)}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    {level >= 1 && <path d="M15 9.8a3 3 0 0 1 0 4.4" />}
    {level >= 2 && <path d="M17.5 7.5a6.3 6.3 0 0 1 0 9" />}
    {level >= 3 && <path d="M20 5.3a9.6 9.6 0 0 1 0 13.4" />}
  </svg>
);

export const SpeakerMutedIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    <path d="m15.5 9.5 5 5M20.5 9.5l-5 5" />
  </svg>
);

export const BatteryIcon = ({ percent = 100, charging = false, ...p }: IconProps & { percent?: number; charging?: boolean }) => (
  <svg {...base(p)}>
    <rect x="2.5" y="7" width="17" height="10" rx="2.5" />
    <path d="M22 10.5v3" />
    <rect
      x="4.5"
      y="9"
      width={Math.max(1, (13 * Math.min(100, Math.max(0, percent))) / 100)}
      height="6"
      rx="1"
      fill="currentColor"
      stroke="none"
    />
    {charging && <path d="m11.5 8-2 4.2h3l-2 3.8" strokeWidth={1.4} stroke="var(--lithe-bg)" />}
  </svg>
);

export const SunIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="3.8" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </svg>
);

export const MoonIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z" />
  </svg>
);

export const LockIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
  </svg>
);

export const SearchIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 5 5" />
  </svg>
);

export const ChevronLeftIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="m14.5 6-6 6 6 6" />
  </svg>
);

export const ChevronRightIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="m9.5 6 6 6-6 6" />
  </svg>
);

export const CheckIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

export const EyeIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const EyeOffIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.4M6.3 7.3A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9.2 9.2 0 0 0 4.6-1.2" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    <path d="M3.5 3.5 20.5 20.5" />
  </svg>
);

export const CloseIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
  </svg>
);

export const FolderIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.8l2 2h7.2A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />
  </svg>
);

export const FileIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
    <path d="M14 3v5h5" />
  </svg>
);

export const PowerIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 3v8" />
    <path d="M6.3 6.8a8 8 0 1 0 11.4 0" />
  </svg>
);

export const BellIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </svg>
);

// ---------------------------------------------------------------- window controls

export const MinimizeIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M6 12h12" />
  </svg>
);

export const EnterFullScreenIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M14 5h5v5M10 19H5v-5M19 5l-6 6M5 19l6-6" />
  </svg>
);

export const ExitFullScreenIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M19 10h-5V5M5 14h5v5M14 10l6-6M10 14l-6 6" />
  </svg>
);

// ---------------------------------------------------------------- settings categories

export const MonitorIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M9 20h6M12 16v4" />
  </svg>
);

export const BrushIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M14.5 4.5 19.5 9.5 11 18H6v-5z" />
    <path d="M12.5 6.5l5 5" />
  </svg>
);

export const AppsIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="4" y="4" width="7" height="7" rx="2" />
    <rect x="13" y="4" width="7" height="7" rx="2" />
    <rect x="4" y="13" width="7" height="7" rx="2" />
    <path d="M16.5 13.5v6M13.5 16.5h6" />
  </svg>
);

export const UserIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="8.5" r="3.8" />
    <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
  </svg>
);

export const GlobeIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5z" />
  </svg>
);

export const KeyboardIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M7 10h.01M10 10h.01M13 10h.01M16 10h.01M8 14h8" />
  </svg>
);

export const ClockIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

export const PlusIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const TrashIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9l1-12.5" />
  </svg>
);

// ---------------------------------------------------------------- files

export const HomeIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 11.5 12 5l8 6.5M6.5 9.8V19h11V9.8" />
  </svg>
);

export const DocumentIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
    <path d="M14 3v5h5M8.5 13h7M8.5 16.5h7" />
  </svg>
);

export const DownloadIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
  </svg>
);

export const PictureIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3.5" y="5" width="17" height="14" rx="2" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="m4.5 17 5-5 3.5 3.5 2.5-2.5 4 4" />
  </svg>
);

export const MusicIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M9 17V6l10-2v11" />
    <circle cx="6.5" cy="17" r="2.5" />
    <circle cx="16.5" cy="15" r="2.5" />
  </svg>
);

export const VideoIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3.5" y="6" width="12" height="12" rx="2" />
    <path d="m15.5 10.5 5-3v9l-5-3" />
  </svg>
);

export const DriveIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3.5" y="13" width="17" height="6" rx="1.5" />
    <path d="M5 13 7.5 5.5h9L19 13M16.5 16h.01" />
  </svg>
);

export const EjectIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 5 5 13h14z" />
    <path d="M5 18h14" />
  </svg>
);

export const ListViewIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
  </svg>
);

export const RestoreIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" />
    <path d="M4.5 4.5V9H9" />
  </svg>
);

export const TerminalIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <path d="m7 9.5 3 2.5-3 2.5M12.5 15h4" />
  </svg>
);

/** A processor / graphics chip. */
export const ChipIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
    <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
  </svg>
);

/** Memory (RAM) stick. */
export const MemoryIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="7" width="18" height="9" rx="1.5" />
    <path d="M7 10v3M11 10v3M15 10v3M5 16v2.5M19 16v2.5" />
  </svg>
);

export const ShieldIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 3.5l7 2.8v5.2c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6.3l7-2.8z" />
    <path d="M9 12l2.2 2.2L15.5 10" />
  </svg>
);

/** Iris (the local assistant). */
export const SparkleIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9L12 3.5z" />
    <path d="M18.5 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z" />
  </svg>
);

export const PackageIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
    <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
  </svg>
);

export const RestartIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.5 4.5v4h-4" />
  </svg>
);

export const KeyIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="8" cy="15" r="4" />
    <path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" />
  </svg>
);

// ---------------------------------------------------------------- Settings v4

export const GamepadIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M7.5 7h9a4.5 4.5 0 0 1 4.4 5.4l-.9 4.4a2 2 0 0 1-3.4 1L14.7 16H9.3l-1.9 1.8a2 2 0 0 1-3.4-1l-.9-4.4A4.5 4.5 0 0 1 7.5 7z" />
    <path d="M8 10.5v3M6.5 12h3M15.5 11h.01M17.5 13h.01" />
  </svg>
);

export const AccessibilityIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="4.8" r="1.6" />
    <path d="M5 8.5c2.4.7 4.7 1 7 1s4.6-.3 7-1M12 9.5v4.5M12 14l-3 6M12 14l3 6" />
  </svg>
);

export const PrinterIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M7 9V4h10v5" />
    <rect x="4" y="9" width="16" height="7" rx="1.5" />
    <path d="M7 14h10v6H7z" />
  </svg>
);

export const MouseIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="6.5" y="3.5" width="11" height="17" rx="5.5" />
    <path d="M12 7v3" />
  </svg>
);

export const GaugeIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4.5 16.5a8 8 0 1 1 15 0" />
    <path d="M12 14l4-4.5" />
    <circle cx="12" cy="14" r="1" />
  </svg>
);

export const LayersIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3.5" y="5" width="11" height="9" rx="1.5" />
    <path d="M9.5 18h9a2 2 0 0 0 2-2V9" />
  </svg>
);

export const DockIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M7 16.5h10" strokeWidth={2.6} />
  </svg>
);

export const TopBarIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M3 8.5h18" />
  </svg>
);

export const UsersIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3.5 19a5.5 5.5 0 0 1 11 0M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.5 14.2A5.5 5.5 0 0 1 20.5 19" />
  </svg>
);

export const EarIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5.5 1.6" />
    <path d="M10 9.5a2 2 0 0 1 4 0c0 1.3-1.2 1.8-1.5 3" />
  </svg>
);

export const HandIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10.5V4.5a1.5 1.5 0 0 1 3 0v6M14 10.5V6a1.5 1.5 0 0 1 3 0v7.5a6.5 6.5 0 0 1-12.2 3.1L3.4 13a1.5 1.5 0 0 1 2.5-1.7L8 14" />
  </svg>
);

export const PulseIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
  </svg>
);

export const CopyIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </svg>
);

export const StarIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 4l2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7L9.6 9 12 4z" />
  </svg>
);

export const HotspotIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="1.6" />
    <path d="M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
  </svg>
);

export const RocketIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M14.5 4.5c2.8-.7 4.6-.3 5 .1.4.4.8 2.2.1 5-1 3.6-4.6 6.8-7.6 8.4l-4-4c1.6-3 4.9-6.6 8.5-7.5z" />
    <path d="M8 14l-3 .5L7.5 11M10 16l-.5 3 3.5-2.5M15 9h.01" />
  </svg>
);

export const SpeakerWaveIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </svg>
);

export const MicIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="9" y="3.5" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
  </svg>
);

export const RefreshIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M19.5 12a7.5 7.5 0 0 1-13.1 5M4.5 12a7.5 7.5 0 0 1 13.1-5" />
    <path d="M17.8 3.5v3.7h-3.7M6.2 20.5v-3.7h3.7" />
  </svg>
);
