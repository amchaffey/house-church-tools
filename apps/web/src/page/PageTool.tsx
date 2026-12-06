import { pagePath } from '@hct/contracts';
import { Download, ExternalLink, GripVertical, Link2, Plus, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMe } from '@hct/kernel-sdk/client';
import { Button, Dialog, DialogContent, Input, Label, PageHeader, Textarea, ToolIcon, ToolLayout, cn, toast } from '@hct/ui';
import { CalendarDays, Copy, Globe } from 'lucide-react';
import QRCode from 'qrcode';
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { kernel } from '../lib.ts';
import { moduleUis } from '../modules.ts';
import { Card, errText } from '../admin/common.tsx';
import { NotAvailable } from '../pages/NotAvailable.tsx';

type Value = 'anyone' | 'members';

/** Members / Anyone, as two radio buttons in one pill. */
function Who(props: { value: Value; onChange: (v: Value) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={props.label} className="grid w-[184px] shrink-0 grid-cols-2 gap-1 rounded-[10px] bg-muted p-[3px]">
      {(['members', 'anyone'] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={props.value === v}
          onClick={() => props.value !== v && props.onChange(v)}
          className={cn(
            'h-[30px] rounded-md text-[14px] font-medium',
            props.value === v ? 'bg-card text-primary shadow-[0_1px_2px_rgb(0_0_0/.08)]' : 'text-foreground/80 hover:text-foreground',
          )}
        >
          {v === 'members' ? 'Members' : 'Anyone'}
        </button>
      ))}
    </div>
  );
}

const useAdminPage = () => useQuery({ queryKey: ['page-admin'], queryFn: () => kernel.pageAdmin.get() });

/** The Landing Page tool's dashboard tile and top-bar identity. */
export const PAGE_TOOL = { hue: 'cyan', icon: Globe, label: 'Landing Page' } as const;

/** Holds `core.page`: house church admins through `*`, plus anyone granted it in Groups & permissions. */
export const useCanEditPage = () => {
  const me = useMe();
  return !!me.user.communityId && me.grants.some((g) => g.permission === '*' || g.permission === 'core.page');
};

function PageFrame(props: { children: ReactNode }) {
  if (!useCanEditPage()) return <NotAvailable />;
  return (
    <ToolLayout toolName={PAGE_TOOL.label} hue={PAGE_TOOL.hue}>
      {props.children}
    </ToolLayout>
  );
}

/** The Landing Page tool: who sees what, the verse, the admin's own links, and the share card. */
export function PageTool() {
  const qc = useQueryClient();
  const q = useAdminPage();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['page-admin'] });
    qc.invalidateQueries({ queryKey: ['page'] });
  };
  const visibility = useMutation({
    mutationFn: (v: { group: string; value: Value }) => kernel.pageAdmin.setVisibility(v),
    onSuccess: refresh,
    onError: (e) => toast(errText(e)),
  });
  if (!q.data)
    return (
      <PageFrame>
        <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      </PageFrame>
    );
  const d = q.data;
  const url = `${window.location.origin}${pagePath(d.slug)}`;
  return (
    <PageFrame>
      <PageHeader
        title="Landing page"
        description="Tools put their own buttons on the page. Everything is members only until you switch it to Anyone."
        action={
          <Button variant="outline" asChild>
            <a href={pagePath(d.slug)} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> Open page
            </a>
          </Button>
        }
      />
      <div className="grid max-w-[720px] gap-6">
        <section aria-labelledby="who">
          <h2 id="who" className="mb-2 text-[13px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">
            Who sees what
          </h2>
          <Card>
            {d.groups.map((g) => {
              const ui = moduleUis.find((m) => m.id === g.key)?.ui;
              return (
                <div key={g.key} className="flex items-center gap-3 border-t px-3.5 py-2.5 first:border-t-0">
                  {ui ? (
                    <ToolIcon hue={ui.tile.hue} icon={ui.tile.icon} size={32} />
                  ) : (
                    <ToolIcon hue="slate" icon={CalendarDays} size={32} />
                  )}
                  <b className="min-w-0 flex-1 font-medium">{g.label}</b>
                  <Who label={`Who sees ${g.label}`} value={g.value} onChange={(value) => visibility.mutate({ group: g.key, value })} />
                </div>
              );
            })}
          </Card>
        </section>

        <VerseCard verse={d.verse} onSaved={refresh} />
        <LinksCard links={d.links} onChange={refresh} />

        <section aria-labelledby="share">
          <h2 id="share" className="mb-2 text-[13px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">
            Share
          </h2>
          <ShareCard url={url} slug={d.slug} />
        </section>
      </div>
    </PageFrame>
  );
}

function VerseCard(props: { verse: string; onSaved: () => void }) {
  const [text, setText] = useState(props.verse);
  useEffect(() => setText(props.verse), [props.verse]);
  const save = useMutation({
    mutationFn: (verse: string) => kernel.pageAdmin.setVerse({ verse }),
    onSuccess: () => {
      props.onSaved();
      toast('Saved');
    },
    onError: (e) => toast(errText(e)),
  });
  return (
    <section aria-labelledby="verse">
      <h2 id="verse" className="mb-2 text-[13px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">
        Verse
      </h2>
      <Card className="p-4">
        <Label htmlFor="verse-text" className="sr-only">
          Verse
        </Label>
        <Textarea
          id="verse-text"
          rows={3}
          maxLength={400}
          value={text}
          placeholder="Shown under the name at the top of the page. Everyone can read it."
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text.trim() !== props.verse && save.mutate(text)}
        />
      </Card>
    </section>
  );
}

type AdminLink = { id: string; title: string; url: string; value: Value };

function LinksCard(props: { links: AdminLink[]; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  // order while dragging / after a move, until the server list catches up
  const [order, setOrder] = useState<string[] | null>(null);
  const dragging = useRef<string | null>(null);
  const links = order ? order.flatMap((id) => props.links.filter((l) => l.id === id)) : props.links;
  useEffect(() => setOrder(null), [props.links]);

  const reorder = useMutation({
    mutationFn: (ids: string[]) => kernel.pageAdmin.reorderLinks({ ids }),
    onSuccess: props.onChange,
    onError: (e) => {
      setOrder(null);
      toast(errText(e));
    },
  });
  const visibility = useMutation({
    mutationFn: (v: { id: string; value: Value }) => kernel.pageAdmin.setVisibility({ group: `link:${v.id}`, value: v.value }),
    onSuccess: props.onChange,
    onError: (e) => toast(errText(e)),
  });
  const add = useMutation({
    mutationFn: (v: Parameters<typeof kernel.pageAdmin.addLink>[0]) => kernel.pageAdmin.addLink(v),
    onSuccess: props.onChange,
    onError: (e) => toast(errText(e)),
  });
  const remove = useMutation({
    mutationFn: (l: AdminLink) => kernel.pageAdmin.deleteLink({ id: l.id }),
    onSuccess: props.onChange,
    onError: (e) => toast(errText(e)),
  });

  const move = (id: string, to: number) => {
    const ids = links.map((l) => l.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    setOrder(ids);
    reorder.mutate(ids);
  };
  const onDrop = (e: DragEvent, overId: string) => {
    e.preventDefault();
    const id = dragging.current;
    dragging.current = null;
    if (id && id !== overId)
      move(
        id,
        links.findIndex((l) => l.id === overId),
      );
  };
  const askRemove = (l: AdminLink) => {
    const index = links.findIndex((x) => x.id === l.id);
    remove.mutate(l, {
      onSuccess: () =>
        toast('Link removed', {
          action: { label: 'Undo', onClick: () => add.mutate({ title: l.title, url: l.url, value: l.value, index }) },
        }),
    });
  };

  return (
    <section aria-labelledby="links">
      <div className="mb-2 flex items-center justify-between">
        <h2 id="links" className="text-[13px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">
          Your links
        </h2>
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus /> Add link
        </Button>
      </div>
      <Card>
        {links.length === 0 ? (
          <p className="px-4 py-4 text-[14px] text-muted-foreground">
            No links yet. Add one to show a button for a website, a form or a document.
          </p>
        ) : (
          links.map((l, i) => (
            // biome-ignore lint/a11y/noStaticElementInteractions: drag is a shortcut; the grip button moves the row with the arrow keys
            <div
              key={l.id}
              draggable
              onDragStart={() => {
                dragging.current = l.id;
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => onDrop(e, l.id)}
              className="flex items-center gap-2.5 border-t px-3 py-2.5 first:border-t-0"
            >
              <button
                type="button"
                aria-label={`Move ${l.title}. Use the up and down arrow keys, or drag.`}
                className="grid size-8 shrink-0 cursor-grab place-items-center rounded-md text-muted-foreground hover:bg-muted"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    move(l.id, i + (e.key === 'ArrowUp' ? -1 : 1));
                  }
                }}
              >
                <GripVertical className="size-4" />
              </button>
              <ToolIcon hue="primary" icon={Link2} size={32} />
              <div className="min-w-0 flex-1">
                <b className="block truncate font-medium">{l.title}</b>
                <span className="block truncate text-[13px] text-muted-foreground">{l.url}</span>
              </div>
              <Who label={`Who sees ${l.title}`} value={l.value} onChange={(value) => visibility.mutate({ id: l.id, value })} />
              <Button variant="ghost" size="icon" className="size-8" aria-label={`Delete ${l.title}`} onClick={() => askRemove(l)}>
                <X />
              </Button>
            </div>
          ))
        )}
      </Card>
      <AddLinkDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdd={(v) =>
          add.mutate(v, {
            onSuccess: () => {
              setAdding(false);
              toast('Link added');
            },
          })
        }
        busy={add.isPending}
      />
    </section>
  );
}

function AddLinkDialog(props: { open: boolean; onClose: () => void; onAdd: (v: { title: string; url: string }) => void; busy: boolean }) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (props.open) {
      setTitle('');
      setUrl('');
    }
  }, [props.open]);
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent title="Add a link" description="New links are members only. Switch one to Anyone in the list if guests should see it.">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            props.onAdd({ title: title.trim(), url: url.trim() });
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="link-title">Label</Label>
            <Input id="link-title" required maxLength={80} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="link-url">Address</Label>
            <Input id="link-url" required inputMode="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
          </div>
          <div className="mt-1 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={props.busy}>
              Add link
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The link, Copy link, and a QR code drawn here in the browser (nothing is sent anywhere). */
function ShareCard(props: { url: string; slug: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) QRCode.toCanvas(canvas.current, props.url, { width: 192, margin: 1, errorCorrectionLevel: 'M' }).catch(() => {});
  }, [props.url]);
  const download = async () => {
    // Bigger than the one on screen, so it prints sharply.
    const href = await QRCode.toDataURL(props.url, { width: 1024, margin: 2, errorCorrectionLevel: 'M' });
    const a = document.createElement('a');
    a.href = href;
    a.download = `${props.slug}-page-qr.png`;
    a.click();
  };
  return (
    <Card className="flex items-center gap-4 p-4">
      <canvas
        ref={canvas}
        role="img"
        aria-label={`QR code for ${props.url}`}
        className="size-24 shrink-0 rounded-lg border bg-white p-1.5"
        style={{ width: 96, height: 96 }}
      />
      <div className="min-w-0 flex-1">
        <span className="inline-block max-w-full rounded-md bg-muted px-2.5 py-1.5 font-mono text-[14px] font-medium break-all">
          {props.url}
        </span>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(props.url).catch(() => {});
              toast('Link copied');
            }}
          >
            <Copy /> Copy link
          </Button>
          <Button size="sm" variant="outline" onClick={download}>
            <Download /> Download PNG
          </Button>
        </div>
      </div>
    </Card>
  );
}
