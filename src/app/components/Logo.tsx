/**
 * The Erratum mark: a slab-serif “e” on a proof slip, struck through in
 * correction red, with a delete pigtail in the margin.
 */
export function LogoMark({ size = 32, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="var(--logo-tile, #141414)" />
      <path
        d="M31.5 17.5c-8.6 0-14.5 6.3-14.5 14.9 0 8.8 5.9 14.6 14.7 14.6 5.6 0 9.9-2.4 12.4-6.6l-3.1-1.9c-2 2.9-4.9 4.4-8.8 4.4-5.7 0-9.6-3.9-10-10.1h22.7c.1-.6.1-1.3.1-1.9 0-8-5.2-13.4-13.5-13.4Zm-9.2 11.9c.6-5 4.1-8.4 9-8.4 4.8 0 7.7 3.3 7.9 8.4H22.3Z"
        fill="var(--logo-ink, #F4F0E8)"
        fillRule="evenodd"
      />
      <path d="M12 41.5 52.5 24" stroke="#E2402B" strokeWidth="4.2" strokeLinecap="round" />
      <path d="M47 13.5c2.6-2.4 6.6-1.4 6.6 1.8 0 2.9-3.9 3.6-4.7 1.2-.7-2.2 2.2-3.9 4.4-2.5" stroke="#E2402B" strokeWidth="2.2" strokeLinecap="round" fill="none" />
    </svg>
  );
}
