import { Button, Sheet, SheetContent, Tabs, TabsList, TabsTrigger, toast } from '@hct/ui';
import { zipSync } from 'fflate';
import { Copy, Download, Share2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { capoLabel, toPlainText } from '../shared/index.ts';
import { fileSafe, renderSongImages } from './image.ts';
import { renderFor } from './model.ts';

export interface ShareItem {
  id: string;
  title: string;
  artist: string | null;
  body: string;
  defaultKey: string | null;
  /** The key to show (the set's key, or the key on screen). */
  key: string | null;
  capo?: number;
  footer: string[];
}

// The app's content security policy allows data: images but not blob: ones.
const toDataUrl = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

interface Img {
  name: string;
  blob: Blob;
  url: string;
}

/** Share as image: Lyrics or Chords, preview, Share (Web Share API with files) or Download (PNG, or a zip for several), Copy text. */
export function ShareSheet(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  items: ShareItem[];
  name: string;
  defaultMode?: 'lyrics' | 'chords';
  ready?: boolean;
}) {
  const [mode, setMode] = useState<'lyrics' | 'chords'>(props.defaultMode ?? 'lyrics');
  const [imgs, setImgs] = useState<Img[]>([]);
  const [busy, setBusy] = useState(false);
  const { items } = props;
  const ready = props.ready ?? true;
  const open = props.open && ready;

  useEffect(() => {
    if (!open) return;
    let dead = false;
    setBusy(true);
    (async () => {
      const all: Img[] = [];
      for (const [i, it] of items.entries()) {
        const { rendered, shown } = renderFor(it.body, it.defaultKey, it.key, mode === 'chords' ? (it.capo ?? 0) : 0);
        const cap = mode === 'chords' ? capoLabel(shown, it.capo ?? 0) : null;
        const blobs = await renderSongImages({
          title: it.title,
          artist: it.artist,
          keyLine: mode === 'chords' ? `Key of ${shown}${cap ? ` · ${cap}` : ''}` : null,
          song: rendered,
          mode,
          footer: it.footer,
        });
        const dataUrls = await Promise.all(blobs.map(toDataUrl));
        blobs.forEach((blob, n) => {
          const url = dataUrls[blobs.indexOf(blob)] ?? '';
          const num = items.length > 1 ? `${String(i + 1).padStart(2, '0')}-` : '';
          all.push({ name: `${num}${fileSafe(it.title)}${blobs.length > 1 ? `-${n + 1}` : ''}.png`, blob, url });
        });
      }
      if (!dead) setImgs(all);
    })()
      .catch(() => toast('Could not draw the image'))
      .finally(() => !dead && setBusy(false));
    return () => {
      dead = true;
    };
  }, [open, items, mode]);

  const files = useMemo(() => imgs.map((i) => new File([i.blob], i.name, { type: 'image/png' })), [imgs]);
  const canShare =
    typeof navigator !== 'undefined' &&
    !!navigator.canShare?.({ files: files.length ? files : [new File([], 'a.png', { type: 'image/png' })] });

  const save = (blob: Blob, name: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const download = async () => {
    if (imgs.length === 1) return save(imgs[0]!.blob, imgs[0]!.name);
    const entries: Record<string, Uint8Array> = {};
    for (const i of imgs) entries[i.name] = new Uint8Array(await i.blob.arrayBuffer());
    const zip = zipSync(entries, { level: 0 });
    save(new Blob([zip as BlobPart], { type: 'application/zip' }), `${fileSafe(props.name)}.zip`);
  };

  const share = async () => {
    try {
      await navigator.share({ files, title: props.name });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast('Could not open the share sheet. Use Download instead.');
    }
  };

  const copyText = async () => {
    const text = items
      .map((it) => {
        const { rendered } = renderFor(it.body, it.defaultKey, it.key, mode === 'chords' ? (it.capo ?? 0) : 0);
        return `${it.title}${it.artist ? ` (${it.artist})` : ''}\n\n${toPlainText(rendered, { chords: mode === 'chords' })}\n\n${it.footer.join('\n')}`;
      })
      .join('\n\n----\n\n');
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied');
    } catch {
      toast('Could not copy. Select the text and copy it yourself.');
    }
  };

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title="Share as image"
        description={`${props.name}${items.length > 1 ? ` · ${items.length} songs` : ''}`}
        footer={
          <div className="flex w-full flex-wrap justify-between gap-2">
            <Button variant="ghost" onClick={copyText} disabled={!ready}>
              <Copy /> Copy text
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={download} disabled={!ready || busy || imgs.length === 0}>
                <Download /> {imgs.length > 1 ? 'Download zip' : 'Download PNG'}
              </Button>
              {canShare ? (
                <Button onClick={share} disabled={!ready || busy || imgs.length === 0}>
                  <Share2 /> Share
                </Button>
              ) : null}
            </div>
          </div>
        }
      >
        <div className="mb-4 flex items-center gap-3">
          <span className="text-[13px] font-medium text-muted-foreground">Show</span>
          <Tabs value={mode} onValueChange={(v) => setMode(v as 'lyrics' | 'chords')}>
            <TabsList>
              <TabsTrigger value="lyrics">Lyrics</TabsTrigger>
              <TabsTrigger value="chords">Chords</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        {busy && imgs.length === 0 ? <p className="text-muted-foreground">Drawing the image…</p> : null}
        <div className="flex flex-col gap-4">
          {imgs.map((i) => (
            <img key={i.url} src={i.url} alt={i.name} className="w-full rounded-md border bg-white" />
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
