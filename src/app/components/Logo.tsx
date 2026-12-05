/**
 * The Erratum mark: an editorial serif “e” (Newsreader) struck through in
 * correction red, the stroke ending in a proofreader's delete loop.
 */
const E_PATH =
  'M513 913Q632 913 714 864Q796 815 842 720.5Q888 626 898 490L302 490Q304 385 342 311Q381 233 454.5 193.5Q528 154 629 154Q674 154 714.5 162Q755 170 794 187Q833 204 872 230L898 175Q839 113 778 68.5Q717 24 651 0Q585 -24 512 -24Q379 -24 279 34Q179 92 123.5 195Q68 298 68 431Q68 566 120.5 675.5Q173 785 272.5 849Q372 913 513 913ZM306 583L654 597Q648 654 635 695Q616 752 581 780.5Q546 809 494 809Q437 809 393.5 778Q350 747 326 680Q312 639 306 583Z';

export function LogoMark({ size = 32, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="var(--logo-tile, #141414)" />
      <path d={E_PATH} transform="translate(12.15 49.89) scale(0.038 -0.038)" fill="var(--logo-ink, #F4F0E8)" />
      <path
        d="M10.5 43.5 L45.5 26.5 C51.5 23.6 55.6 18.4 52.6 14.6 C49.8 11 44.2 13.8 46.4 17.6 C48.2 20.6 52.6 20.4 56 18"
        stroke="#E2402B"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}
