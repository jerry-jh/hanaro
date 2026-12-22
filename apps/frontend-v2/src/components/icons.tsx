const paths = {
  home: ["m3 10 9-7 9 7", "M5 9v11h5v-6h4v6h5V9"],
  vault: ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z", "M8 8h8v8H8z", "M12 10v4m-2-2h4M7 20v2m10-2v2"],
  vote: ["m8 8 4-5 5 4-4 5Z", "m5 11-2 4v6h18v-6l-2-4", "M3 15h18m-12-4h6"],
  bell: ["M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9", "M10 21h4"],
  down: ["m7 10 5 5 5-5"],
  right: ["m9 6 6 6-6 6"],
  close: ["m6 6 12 12M6 18 18 6"],
  incoming: ["M17 7 7 17M7 7v10h10"],
  outgoing: ["M7 17 17 7M7 7h10v10"],
  person: ["M15.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z", "M5 21v-2a7 7 0 0 1 14 0v2"],
} as const;
export function Icon({ name, size = 22 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {paths[name].map((d) => <path key={d} d={d} />)}
  </svg>;
}
