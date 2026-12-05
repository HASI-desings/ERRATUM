import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 18, children, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      {children}
    </svg>
  );
}

export const IconOpen = (p: P) => (
  <Svg {...p}>
    <path d="M4 19.5V5.8c0-.7.6-1.3 1.3-1.3h4.2l2 2.2h7.2c.7 0 1.3.6 1.3 1.3v1.5" />
    <path d="M4 19.5 6.4 11c.2-.6.7-1 1.3-1h13c.8 0 1.4.8 1.2 1.6l-2 7.2c-.2.6-.7 1-1.3 1H4Z" />
  </Svg>
);

export const IconSearch = (p: P) => (
  <Svg {...p}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 5 5" />
    <path d="M7.8 10.5h5.4" stroke="#E2402B" />
  </Svg>
);

export const IconUndo = (p: P) => (
  <Svg {...p}>
    <path d="M8.5 7.5 4.5 11.5l4 4" />
    <path d="M4.8 11.5h9.7a5 5 0 0 1 0 10H11" />
  </Svg>
);

export const IconRedo = (p: P) => (
  <Svg {...p}>
    <path d="m15.5 7.5 4 4-4 4" />
    <path d="M19.2 11.5H9.5a5 5 0 0 0 0 10H13" />
  </Svg>
);

export const IconExport = (p: P) => (
  <Svg {...p}>
    <path d="M12 3.5v11" />
    <path d="m7.8 7.7 4.2-4.2 4.2 4.2" />
    <path d="M5 13.5v4.8c0 1.2 1 2.2 2.2 2.2h9.6c1.2 0 2.2-1 2.2-2.2v-4.8" />
  </Svg>
);

export const IconDownload = (p: P) => (
  <Svg {...p}>
    <path d="M12 3.5v11.5" />
    <path d="m7.8 10.8 4.2 4.2 4.2-4.2" />
    <path d="M5 20h14" />
  </Svg>
);

export const IconShare = (p: P) => (
  <Svg {...p}>
    <circle cx="6.5" cy="12" r="2.3" />
    <circle cx="17.5" cy="6" r="2.3" />
    <circle cx="17.5" cy="18" r="2.3" />
    <path d="m8.6 10.9 6.8-3.8M8.6 13.1l6.8 3.8" />
  </Svg>
);

export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
);

export const IconUp = (p: P) => (
  <Svg {...p}>
    <path d="m6.5 14.5 5.5-5.5 5.5 5.5" />
  </Svg>
);

export const IconDown = (p: P) => (
  <Svg {...p}>
    <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
  </Svg>
);

export const IconSun = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4" />
  </Svg>
);

export const IconMoon = (p: P) => (
  <Svg {...p}>
    <path d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1Z" />
  </Svg>
);

export const IconCheck = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Svg>
);

export const IconWarn = (p: P) => (
  <Svg {...p}>
    <path d="M12 4 21 19.5H3L12 4Z" />
    <path d="M12 10v4.2" />
    <circle cx="12" cy="17" r=".6" fill="currentColor" />
  </Svg>
);

export const IconInfo = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5" />
    <circle cx="12" cy="7.8" r=".6" fill="currentColor" />
  </Svg>
);

export const IconMinus = (p: P) => (
  <Svg {...p}>
    <path d="M6 12h12" />
  </Svg>
);

export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M12 6v12M6 12h12" />
  </Svg>
);

export const IconFit = (p: P) => (
  <Svg {...p}>
    <path d="M4 9V5.5C4 4.7 4.7 4 5.5 4H9M15 4h3.5c.8 0 1.5.7 1.5 1.5V9M20 15v3.5c0 .8-.7 1.5-1.5 1.5H15M9 20H5.5c-.8 0-1.5-.7-1.5-1.5V15" />
  </Svg>
);

export const IconLock = (p: P) => (
  <Svg {...p}>
    <rect x="5" y="10.5" width="14" height="10" rx="2" />
    <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    <circle cx="12" cy="15.5" r="1.2" fill="currentColor" />
  </Svg>
);

export const IconDevice = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="17" height="11.5" rx="1.6" />
    <path d="M8.5 20h7M12 16.5V20" />
  </Svg>
);

export const IconType = (p: P) => (
  <Svg {...p}>
    <path d="M5 6.5V5h14v1.5M12 5v14M9.5 19h5" />
  </Svg>
);

export const IconScan = (p: P) => (
  <Svg {...p}>
    <path d="M4 8V5.5C4 4.7 4.7 4 5.5 4H8M16 4h2.5c.8 0 1.5.7 1.5 1.5V8M20 16v2.5c0 .8-.7 1.5-1.5 1.5H16M8 20H5.5c-.8 0-1.5-.7-1.5-1.5V16" />
    <path d="M7.5 12h9" stroke="#E2402B" />
  </Svg>
);

export const IconReplace = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 8.5h9" />
    <path d="M3.8 9.8 14.2 7.2" stroke="#E2402B" />
    <path d="M4.5 15.5h11" />
    <path d="m13 13 2.6 2.5L13 18" />
  </Svg>
);

export const IconStrike = (p: P) => (
  <Svg {...p}>
    <path d="M7 18.5V8.3a3.3 3.3 0 0 1 6.6 0v.2M7 13.5h5.5" />
    <path d="M3.5 15.5 20.5 9" stroke="#E2402B" strokeWidth={2} />
  </Svg>
);

export const IconTrash = (p: P) => (
  <Svg {...p}>
    <path d="M5 7h14M9.5 7V5.3c0-.4.3-.8.8-.8h3.4c.5 0 .8.4.8.8V7M7 7l.8 12c.1.8.7 1.5 1.6 1.5h5.2c.9 0 1.5-.7 1.6-1.5L17 7" />
  </Svg>
);
