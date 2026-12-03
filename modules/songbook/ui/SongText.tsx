import { cn } from '@hct/ui';
import { type ParsedSong, type Section, chordWords } from '../shared/index.ts';

/** Lyrics or chords-over-lyrics for a parsed (and already transposed) song. */
export function SongText(props: { song: ParsedSong; mode: 'lyrics' | 'chords'; fontSize: number; twoColumns?: boolean }) {
  const { song, mode, fontSize } = props;
  return (
    <div className={cn(props.twoColumns && 'lg:columns-2 lg:gap-12')} style={{ fontSize }}>
      {song.sections.map((s, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: sections have no ids and never reorder
        <SectionView key={i} section={s} mode={mode} />
      ))}
    </div>
  );
}

function SectionView({ section, mode }: { section: Section; mode: 'lyrics' | 'chords' }) {
  return (
    <section
      className={cn('mb-[1.1em] break-inside-avoid', section.kind === 'chorus' && 'border-l-[3px] pl-[0.8em]')}
      style={section.kind === 'chorus' ? { borderColor: 'var(--hue-violet-tint)' } : undefined}
    >
      {section.label ? (
        <h3 className="mb-[0.3em] text-[0.68em] font-semibold tracking-wider text-muted-foreground uppercase">{section.label}</h3>
      ) : null}
      {section.lines.map((l, i) => {
        if (l.type === 'comment') {
          // biome-ignore lint/suspicious/noArrayIndexKey: static list
          return (
            <p key={i} className="text-[0.8em] text-muted-foreground italic">
              {l.text}
            </p>
          );
        }
        if (mode === 'lyrics') {
          const text = l.segs.map((g) => g.text).join('');
          // biome-ignore lint/suspicious/noArrayIndexKey: static list
          return (
            <p key={i} className="min-h-[1.2em] leading-[1.45] whitespace-pre-wrap">
              {text}
            </p>
          );
        }
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: static list
          <div key={i} className="flex flex-wrap items-end leading-[1.25]">
            {chordWords(l.segs).map((w, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static list
              <span key={j} className="inline-flex whitespace-nowrap">
                {w.map((g, k) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static list
                  <span key={k} className="inline-flex flex-col">
                    <span className="min-h-[1.3em] pr-[0.4em] text-[0.82em] font-semibold whitespace-pre text-hue-violet">
                      {g.chord ?? ''}
                    </span>
                    <span className="min-h-[1.25em] whitespace-pre">{g.text || (g.chord ? ' ' : '')}</span>
                  </span>
                ))}
              </span>
            ))}
          </div>
        );
      })}
    </section>
  );
}

export function CcliFooter({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <footer className="mt-8 border-t pt-4 text-[13px] leading-5 text-muted-foreground">
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
    </footer>
  );
}
