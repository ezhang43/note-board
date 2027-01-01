// The ants in the empty places (owner pick, 2027-01-01): flat, in the app icon's own shapes and the theme's own ink (.ant in
// overlays.css). Only where there is nothing to show yet, or nothing left to do: never on a board with blocks (the ant hill on
// the board was taken off again, 2026-10-06).

/** One ant walking to the left, as in the icon (public/busyants-icon.svg). */
function Body() {
  return (
    <g fill="currentColor" stroke="currentColor" strokeLinecap="round">
      <path d="M160 160Q150 112 116 96M214 156Q228 108 264 94" fill="none" strokeWidth="14" />
      <path d="M250 334L240 380M292 338L298 384M346 362L364 400" fill="none" strokeWidth="20" />
      <g stroke="none">
        <circle cx="114" cy="94" r="16" />
        <circle cx="266" cy="92" r="16" />
        <circle cx="350" cy="306" r="76" />
        <circle cx="268" cy="300" r="34" />
        <circle cx="186" cy="244" r="94" />
      </g>
    </g>
  );
}

const line = { fill: 'none', strokeWidth: 12, strokeLinecap: 'round' } as const;

/** An ant with a mug of tea: today's checklist is done, or nothing is completed yet. */
export function TeaAnt() {
  return (
    <svg className="ant" width="132" height="96" viewBox="-190 40 660 480" aria-hidden>
      <path d="M-160 404H440M-92 232q-20-26 0-50t0-50M-36 232q-20-26 0-50t0-50" stroke="var(--ant-soft)" {...line} />
      <Body />
      <path d="M-16 300h22a40 40 0 0 1 0 80h-30" fill="none" stroke="var(--honey)" strokeWidth="20" />
      <path d="M-134 268h128v84a46 46 0 0 1-46 46h-36a46 46 0 0 1-46-46z" fill="var(--honey)" />
    </svg>
  );
}

/** An ant carrying a card: the start of an empty board. */
export function CarryAnt() {
  return (
    <svg className="ant" width="84" height="73" viewBox="60 -60 460 480" aria-hidden>
      <path d="M90 404H490" stroke="var(--ant-soft)" {...line} />
      <g transform="rotate(9 400 130)">
        <rect x="290" y="20" width="196" height="200" rx="30" fill="var(--honey)" />
        <rect x="312" y="66" width="152" height="132" rx="16" fill="var(--card-bg)" />
        <path d="M368 104h64M368 158h44" stroke="currentColor" {...line} />
        <path d="M328 92h24v24h-24zM328 146h24v24h-24z" stroke="currentColor" fill="none" strokeWidth="9" strokeLinejoin="round" />
      </g>
      <Body />
    </svg>
  );
}

/** Three ants in a line: no habits yet. */
export function AntLine() {
  return (
    <svg className="ant" width="176" height="62" viewBox="-150 60 1290 360" aria-hidden>
      <path d="M-130 404H1110" stroke="var(--ant-soft)" {...line} />
      <Body />
      <g transform="translate(428 101) scale(.75)">
        <Body />
      </g>
      <g transform="translate(800 181) scale(.55)">
        <Body />
      </g>
      <circle cx="-84" cy="376" r="22" fill="var(--honey)" />
      <circle cx="0" cy="376" r="22" fill="var(--honey)" />
    </svg>
  );
}
