import { Link, useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, CardTitle, EmptyState, Label, PageHeader, Select, toast } from '@hct/ui';
import { Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type ImportSong, extractTrialJson, normalizeTrial } from '../shared/index.ts';
import { client, orpc } from './api.ts';

const SKIP = '-';

type Result = Awaited<ReturnType<typeof client.import.run>>;

/** Church admin: import songs from the trial songbook (its downloaded HTML page, or a JSON file). */
export function ImportPage() {
  const qc = useQueryClient();
  const [songs, setSongs] = useState<ImportSong[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  // trial house church id -> real house church id; nothing is imported for a group until one is chosen
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const targets = useQuery(orpc.import.targets.queryOptions());
  const [result, setResult] = useState<Result | null>(null);

  const groupCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of songs ?? []) if (s.scope === 'church') m.set(s.group ?? '', (m.get(s.group ?? '') ?? 0) + 1);
    return [...m];
  }, [songs]);

  const selected = (all: ImportSong[]) => all.filter((s) => s.scope === 'global' || !!mapping[s.group ?? '']);

  const run = useMutation({
    mutationFn: (dryRun: boolean) => client.import.run({ songs: selected(songs ?? []), mapping, dryRun }),
    onSuccess: (r) => {
      setResult(r);
      if (!r.dryRun) {
        qc.invalidateQueries({ queryKey: orpc.songs.key() });
        toast(`Imported ${r.added} ${r.added === 1 ? 'song' : 'songs'}`);
      }
    },
    onError: (e) => toast(e.message),
  });

  const onFile = async (f: File | undefined) => {
    setError('');
    setResult(null);
    setSongs(null);
    if (!f) return;
    setFileName(f.name);
    try {
      const list = normalizeTrial(extractTrialJson(await f.text()));
      if (list.length === 0) throw new Error('No songs found in that file.');
      setSongs(list);
      setMapping({});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.');
    }
  };

  const chosen = songs ? selected(songs) : [];

  return (
    <>
      <PageHeader
        title="Import songs"
        description="Bring over the songs from the trial songbook. Songs marked global become shared with every house church."
      />
      <Card className="mb-4">
        <CardContent className="pt-4 sm:pt-5">
          <Label htmlFor="sb-import-file">Trial songbook file (.html or .json)</Label>
          <input
            id="sb-import-file"
            type="file"
            accept=".html,.htm,.json,application/json,text/html"
            onChange={(e) => onFile(e.target.files?.[0])}
            className="mt-1 block w-full text-[15px] file:mr-3 file:h-10 file:rounded-md file:border file:bg-card file:px-4 file:text-[15px]"
          />
          {error ? <p className="mt-2 text-destructive">{error}</p> : null}
        </CardContent>
      </Card>

      {!songs ? <EmptyState icon={Upload} text="Choose the file you downloaded from the trial songbook." /> : null}

      {songs ? (
        <Card>
          <CardContent className="flex flex-col gap-4 pt-4 sm:pt-5">
            <CardTitle>
              {fileName}: {songs.length} {songs.length === 1 ? 'song' : 'songs'}
            </CardTitle>
            <p className="text-muted-foreground">
              {songs.filter((s) => s.scope === 'global').length} shared with all house churches ·{' '}
              {songs.filter((s) => s.scope === 'church').length} for one house church. Songs for one house church go to the house church you
              choose below.
            </p>
            {groupCounts.length > 0 ? (
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-1.5 text-[14px] font-medium">Which house church gets each group of songs</legend>
                {groupCounts.map(([g, c]) => (
                  <div key={g} className="grid items-center gap-2 sm:grid-cols-2">
                    <span>
                      {g || 'Not marked with a house church'} ({c})
                    </span>
                    <Select
                      value={mapping[g] || SKIP}
                      onValueChange={(v) => setMapping((o) => ({ ...o, [g]: v === SKIP ? '' : v }))}
                      options={[
                        { value: SKIP, label: 'Do not import' },
                        ...(targets.data ?? []).map((t) => ({ value: t.id, label: t.name })),
                      ]}
                      aria-label={`House church for ${g || 'unmarked songs'}`}
                    />
                  </div>
                ))}
              </fieldset>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => run.mutate(true)} disabled={run.isPending || chosen.length === 0}>
                Check for duplicates
              </Button>
              <Button onClick={() => run.mutate(false)} disabled={run.isPending || chosen.length === 0}>
                Import {chosen.length} {chosen.length === 1 ? 'song' : 'songs'}
              </Button>
            </div>
            {result ? (
              <div className="rounded-lg border bg-muted/50 p-3">
                <p className="font-medium">
                  {result.dryRun ? 'Would add' : 'Added'} {result.added} ({result.shared} shared). Skipped {result.skipped.length}{' '}
                  duplicates.
                </p>
                {result.skipped.length > 0 ? (
                  <ul className="mt-2 max-h-60 overflow-auto text-[14px] text-muted-foreground">
                    {result.skipped.map((s, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: static list
                      <li key={i}>
                        {s.title} ({s.reason})
                      </li>
                    ))}
                  </ul>
                ) : null}
                {!result.dryRun ? (
                  <Link to="/songbook" className="mt-3 inline-block text-primary">
                    Go to the songs
                  </Link>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
