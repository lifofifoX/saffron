import type { ComponentChildren } from 'preact'

type IconProps = { size?: number | undefined }

function Icon({ size = 18, children }: IconProps & { children: ComponentChildren }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function SettingsIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </Icon>
  )
}

export function CopyIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <rect x="9" y="9" width="12" height="12" rx="2.5" />
      <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
    </Icon>
  )
}

export function LockIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <rect x="4" y="11" width="16" height="10" rx="2.5" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Icon>
  )
}

export function ShieldIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 3.5l7 2.6v5.2c0 4.3-2.8 7.9-7 9.2-4.2-1.3-7-4.9-7-9.2V6.1z" />
    </Icon>
  )
}

export function SidePanelIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M14 4v16" />
    </Icon>
  )
}

export function ChevronDownIcon({ size = 14 }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M6 9l6 6 6-6" />
    </Icon>
  )
}

export function ChevronLeftIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M15 18l-6-6 6-6" />
    </Icon>
  )
}

export function ArrowUpIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </Icon>
  )
}

export function ArrowDownIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 5v14M19 12l-7 7-7-7" />
    </Icon>
  )
}

export function ArrowUpRightIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M7 17 17 7M8 7h9v9" />
    </Icon>
  )
}

export function DownloadIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 4v11M7 10l5 5 5-5" />
      <path d="M4 17v3h16v-3" />
    </Icon>
  )
}

export function SwapIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />
    </Icon>
  )
}

export function SortIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4" />
    </Icon>
  )
}

// Its length counts as 1, so a row that draws its tick needs no measure of the strokes.
export function CheckIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M20 6L9 17l-5-5" pathLength={1} />
    </Icon>
  )
}

export function MoreIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="5" cy="12" r="1.25" fill="currentColor" />
      <circle cx="12" cy="12" r="1.25" fill="currentColor" />
      <circle cx="19" cy="12" r="1.25" fill="currentColor" />
    </Icon>
  )
}

export function SearchIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </Icon>
  )
}

export function PlusIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  )
}

export function PencilIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m13 7 4 4" />
    </Icon>
  )
}

export function TrashIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="m6 7 1 13h10l1-13" />
      <path d="M10 11v5" />
      <path d="M14 11v5" />
    </Icon>
  )
}

export function RecoveryPhraseIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M7 9h3m4 0h3M7 15h3m4 0h3" />
    </Icon>
  )
}

export function KeyIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="8" cy="16" r="4" />
      <path d="m11 13 9-9" />
      <path d="m16 8 3 3" />
      <path d="m13.5 10.5 2 2" />
    </Icon>
  )
}

export function LinkIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="m9 15 6-6" />
      <path d="m8 10-3 3a4.2 4.2 0 0 0 6 6l3-3M16 14l3-3a4.2 4.2 0 0 0-6-6l-3 3" />
    </Icon>
  )
}

export function ChevronRightIcon({ size = 14 }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M9 18l6-6-6-6" />
    </Icon>
  )
}

export function InfoIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </Icon>
  )
}

export function CloseIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  )
}

export function UploadIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 15V4M7 9l5-5 5 5" />
      <path d="M4 15v5h16v-5" />
    </Icon>
  )
}

export function RefreshIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </Icon>
  )
}

export function WalletIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6" />
      <path d="M17 14h.01" />
    </Icon>
  )
}

// What a coin holds, drawn, so each mark looks the same whatever fonts the computer has: bitcoin's
// B and an inscription's number sign.
export function BitcoinIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M8.5 6.5h5a2.75 2.75 0 0 1 0 5.5h-5zM8.5 12h5.75a2.75 2.75 0 0 1 0 5.5H8.5zM8.5 6.5v11M10.5 4v2.5M13.5 4v2.5M10.5 17.5V20M13.5 17.5V20" />
    </Icon>
  )
}

export function NumberSignIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M9.5 4.5l-2 15M16.5 4.5l-2 15M5 9.5h15M4 14.5h15" />
    </Icon>
  )
}

export function SunIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </Icon>
  )
}

export function MoonIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </Icon>
  )
}

export function ClockIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Icon>
  )
}

export function CodeIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="m8 9-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12" />
    </Icon>
  )
}

export function AddressBookIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <circle cx="12.5" cy="9.5" r="2" />
      <path d="M9.5 14a3 3 0 0 1 6 0" />
    </Icon>
  )
}
