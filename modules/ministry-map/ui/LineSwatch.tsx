export type LineKind = 'disciple' | 'connection' | 'planned';

/** A tiny sample of a map line, so the legend and the panel match what is drawn. */
export function LineSwatch({ kind }: { kind: LineKind }) {
  return (
    <svg width="30" height="10" viewBox="0 0 30 10" aria-hidden="true" className="shrink-0">
      {kind === 'disciple' ? (
        <>
          <line x1="1" y1="5" x2="20" y2="5" stroke="#0B4F4F" strokeWidth="4" strokeLinecap="round" opacity="0.85" />
          <polygon points="29,5 20,1 20,9" fill="#0B4F4F" />
        </>
      ) : (
        <line
          x1="1"
          y1="5"
          x2="29"
          y2="5"
          stroke="var(--hue-teal)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={kind === 'planned' ? '6 4' : undefined}
        />
      )}
    </svg>
  );
}
