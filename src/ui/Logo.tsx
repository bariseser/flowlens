export function Logo({ size = 24 }: { size?: number }) {
  // Original mark: three flow nodes joined by a stream. Not the Apache NiFi logo.
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <rect x="1" y="1" width="30" height="30" rx="9" fill="var(--accent)" />
      <path d="M8 21c4 0 4-10 8-10s4 10 8 10" fill="none" stroke="var(--accent-ink)" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="8" cy="21" r="2.6" fill="var(--accent-ink)" />
      <circle cx="16" cy="11" r="2.6" fill="var(--accent-ink)" />
      <circle cx="24" cy="21" r="2.6" fill="var(--accent-ink)" />
    </svg>
  )
}
