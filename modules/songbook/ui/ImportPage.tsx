import { Link, useMutation, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, CardTitle, Checkbox, EmptyState, Label, PageHeader, toast } from '@hct/ui';
import { Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type ImportSong, extractTrialJson, normalizeTrial } from '../shared/index.ts';
import { client, orpc } from './api.ts';

type Result = Awaited<ReturnType<typeof client.import.run>>;

/** Church admin: import songs from the trial songbook (its downloaded HTML page, or a JSON file). */
export function ImportPage() {
  const qc = useQueryClient();
  const [songs, setSongs] = useState<ImportSong[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<Result | null>(null);

  const groupCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of songs ?? []) if (s.scope === 'church') m.set(s.group ?? '', (m.get(s.group ?? '') ?? 0) + 1);
    return [...m];
  }, [songs]);

  const selected = (all: ImportSong[]) => all.filter((s) => s.scope === 'global' || groups[s.group ?? ''] !== false);

  const run = useMutation({
    mutationFn: (dryRun: boolean) => client.import.run({ songs: selected(songs ?? []), dryRun }),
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
      setGroups({});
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
              {songs.filter((s) => s.scope === 'church').length} for one house church. Songs for one house church are added to your house
              church.
            </p>
            {groupCounts.length > 0 ? (
              <fieldset>
                <legend className="mb-1.5 text-[14px] font-medium">House church songs to bring in</legend>
                {groupCounts.map(([g, c]) => (
                  <label key={g} className="flex min-h-[44px] items-center gap-3">
                    <Checkbox
                      checked={groups[g] !== false}
                      onCheckedChange={(v) => setGroups((o) => ({ ...o, [g]: v === true }))}
                      aria-label={g || 'No house church'}
                    />
                    <span>
                      {g || 'Not marked with a house church'} ({c})
                    </span>
                  </label>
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
