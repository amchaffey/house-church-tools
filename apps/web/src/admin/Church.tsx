import { pagePath, pageSlugProblem, slugify } from '@hct/contracts';
import { useModuleUis } from '@hct/kernel-sdk/client';
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  Sheet,
  SheetContent,
  Switch,
  Textarea,
  toast,
} from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { kernel } from '../lib.ts';
import { AdminFrame, Card, PersonSelect, errText } from './common.tsx';

const zones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
  }
};

type Mode = 'develop' | 'test' | 'live';
const MODE_LABEL: Record<Mode, string> = { develop: 'Develop', test: 'Test', live: 'Live' };

/** Every tool with its release mode. Tools not yet Live are switched on but nobody in a house church can see them. */
const useTools = () => useQuery({ queryKey: ['church', 'modules'], queryFn: () => kernel.church.availableModules() });

function NotLiveNote({ mode }: { mode: Mode | undefined }) {
  if (!mode || mode === 'live') return null;
  return (
    <span className="block text-[13px] text-muted-foreground">
      In {MODE_LABEL[mode]}: hidden from house churches until the developer sets it to Live
    </span>
  );
}

export function HouseChurches() {
  const qc = useQueryClient();
  const uis = useModuleUis();
  const q = useQuery({ queryKey: ['church', 'communities'], queryFn: () => kernel.church.communities() });
  const [adding, setAdding] = useState(false);
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const [addressFor, setAddressFor] = useState<string | null>(null);
  const tools = useTools();
  const modeOf = (id: string) => tools.data?.find((t) => t.id === id)?.mode;
  const label = (id: string) => uis.find((m) => m.id === id)?.ui.tile.label ?? id;
  const archive = useMutation({
    mutationFn: (v: { id: string; archived: boolean }) => kernel.church.setArchived(v),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['church', 'communities'] });
      toast(v.archived ? 'House church archived' : 'House church restored', {
        action: { label: 'Undo', onClick: () => archive.mutate({ id: v.id, archived: !v.archived }) },
      });
    },
    onError: (e) => toast(errText(e)),
  });
  return (
    <AdminFrame church>
      <PageHeader
        title="House churches"
        description="Every house church in this church. Each has its own people, tools and admins."
        action={
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add house church
          </Button>
        }
      />
      {q.isPending ? (
        <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      ) : (q.data ?? []).length === 0 ? (
        <EmptyState
          icon={Building2}
          text="No house churches yet."
          action={<Button onClick={() => setAdding(true)}>Add house church</Button>}
        />
      ) : (
        <div className="grid gap-3">
          {(q.data ?? []).map((c) => (
            <section key={c.id} className="grid gap-3 rounded-lg border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-[17px]">{c.name}</h2>
                  <span className="text-[13px] text-muted-foreground">{pagePath(c.slug)}</span>
                  {c.archivedAt ? <Badge variant="outline">Archived</Badge> : null}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[13px] text-muted-foreground tabular">{c.memberCount} people</span>
                  <Button size="sm" variant="outline" onClick={() => setAddressFor(c.id)}>
                    Change address
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => archive.mutate({ id: c.id, archived: !c.archivedAt })}>
                    {c.archivedAt ? 'Restore' : 'Archive'}
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px]">
                <span className="text-muted-foreground">Admins</span>
                {c.admins.length === 0 ? (
                  <span className="text-muted-foreground">none</span>
                ) : (
                  c.admins.map((a) => (
                    <span key={a.id} className="inline-flex items-center gap-1.5">
                      <Avatar person={{ id: a.id, name: a.name }} size={24} /> {a.name}
                    </span>
                  ))
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {c.modules.length === 0 ? (
                  <span className="text-[13px] text-muted-foreground">No tools switched on</span>
                ) : (
                  c.modules.map((m) => {
                    const mode = modeOf(m);
                    return mode && mode !== 'live' ? (
                      <Badge key={m} variant="outline" title="Hidden from this house church until it is Live">
                        {label(m)} · {MODE_LABEL[mode]}
                      </Badge>
                    ) : (
                      <Badge key={m}>{label(m)}</Badge>
                    );
                  })
                )}
                <Button size="sm" variant="ghost" onClick={() => setToolsFor(c.id)}>
                  Change tools
                </Button>
              </div>
            </section>
          ))}
        </div>
      )}
      <AddSheet open={adding} onClose={() => setAdding(false)} label={label} />
      <AddressSheet community={(q.data ?? []).find((c) => c.id === addressFor) ?? null} onClose={() => setAddressFor(null)} />
      <ToolsSheet community={(q.data ?? []).find((c) => c.id === toolsFor) ?? null} onClose={() => setToolsFor(null)} label={label} />
    </AdminFrame>
  );
}

/** Change the address of a house church's page. Old links and printed QR codes stop working. */
function AddressSheet({ community, onClose }: { community: { id: string; name: string; slug: string } | null; onClose: () => void }) {
  const qc = useQueryClient();
  const moduleIds = useModuleUis();
  const [slug, setSlug] = useState('');
  useEffect(() => setSlug(community?.slug ?? ''), [community]);
  const problem =
    slug && slug !== community?.slug
      ? pageSlugProblem(
          slug,
          moduleIds.map((m) => m.id),
        )
      : null;
  const save = useMutation({
    mutationFn: () => kernel.church.setPageSlug({ id: community!.id, slug }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['church', 'communities'] });
      toast('Page address changed');
      onClose();
    },
    onError: (e) => toast(errText(e)),
  });
  return (
    <Sheet open={!!community} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={community ? `Page address for ${community.name}` : 'Page address'}
        description="Old links and printed QR codes will stop working."
        footer={
          <Button form="hc-address-form" type="submit" disabled={save.isPending || !slug || !!problem || slug === community?.slug}>
            Change address
          </Button>
        }
      >
        <form
          id="hc-address-form"
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Label htmlFor="hc-address">Page address *</Label>
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] text-muted-foreground">{window.location.host}/</span>
            <Input id="hc-address" required value={slug} aria-invalid={!!problem} onChange={(e) => setSlug(e.target.value.toLowerCase())} />
          </div>
          {problem ? <span className="text-[13px] text-destructive">{problem}</span> : null}
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** Switch tools on or off for an existing house church. Each switch saves at once. */
function ToolsSheet({
  community,
  onClose,
  label,
}: {
  community: { id: string; name: string; modules: string[] } | null;
  onClose: () => void;
  label: (id: string) => string;
}) {
  const qc = useQueryClient();
  const mods = useTools();
  const set = useMutation({
    mutationFn: (v: { moduleKey: string; enabled: boolean }) => kernel.church.setModule({ communityId: community!.id, ...v }),
    onSuccess: async (_r, v) => {
      toast(`${label(v.moduleKey)} ${v.enabled ? 'switched on' : 'switched off'}`);
      // Keep the switch disabled until the list shows the new state, so it never flips back.
      await qc.invalidateQueries({ queryKey: ['church', 'communities'] });
    },
    onError: (e) => toast(errText(e)),
  });
  return (
    <Sheet open={!!community} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={community ? `Tools for ${community.name}` : 'Tools'}
        description="Changes save right away. Switching a tool off hides it but keeps its data."
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <div className="flex flex-col gap-1">
          {(mods.data ?? [])
            .filter((m) => m.id !== 'people')
            .map(({ id: m, mode }) => (
              <label key={m} className="flex min-h-10 items-center justify-between gap-3">
                <span>
                  {label(m)}
                  <NotLiveNote mode={mode} />
                </span>
                <Switch
                  aria-label={label(m)}
                  checked={community?.modules.includes(m) ?? false}
                  disabled={set.isPending}
                  onCheckedChange={(enabled) => set.mutate({ moduleKey: m, enabled })}
                />
              </label>
            ))}
          <span className="mt-1 text-[13px] text-muted-foreground">People and Admin are always on.</span>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function AddSheet({ open, onClose, label }: { open: boolean; onClose: () => void; label: (id: string) => string }) {
  const qc = useQueryClient();
  const mods = useTools();
  const moduleIds = useModuleUis();
  const [name, setName] = useState('');
  // The page address follows the name until someone edits it here. It cannot be changed after the house church is added.
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const slugProblem = slug
    ? pageSlugProblem(
        slug,
        moduleIds.map((m) => m.id),
      )
    : null;
  const [admins, setAdmins] = useState([{ firstName: '', lastName: '', email: '' }]);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (open) {
      setName('');
      setSlug('');
      setSlugEdited(false);
      setAdmins([{ firstName: '', lastName: '', email: '' }]);
      setPicked([]);
    }
  }, [open]);
  const create = useMutation({
    mutationFn: () =>
      kernel.church.createCommunity({ name, slug: slug || undefined, modules: picked, admins: admins.filter((a) => a.email.trim()) }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['church', 'communities'] });
      toast(
        r.invitesFailed > 0
          ? `${name} added. ${r.invitesFailed} sign-in ${r.invitesFailed === 1 ? 'email' : 'emails'} could not be sent. Check the mail settings in Admin › Emails.`
          : `${name} added. Its admins got an email to set up their sign-in.`,
      );
      onClose();
    },
    onError: (e) => toast(errText(e)),
  });
  const setAdmin = (i: number, k: 'firstName' | 'lastName' | 'email', v: string) =>
    setAdmins(admins.map((a, j) => (j === i ? { ...a, [k]: v } : a)));
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title="Add house church"
        description="The admins you add get an email to set up their sign-in."
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="hc-form" disabled={create.isPending || !!slugProblem}>
              Add house church
            </Button>
          </>
        }
      >
        <form
          id="hc-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="hc-name">Name *</Label>
            <Input
              id="hc-name"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!slugEdited) setSlug(slugify(e.target.value));
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="hc-slug">Page address *</Label>
            <div className="flex items-center gap-1.5">
              <span className="text-[14px] text-muted-foreground">{window.location.host}/</span>
              <Input
                id="hc-slug"
                required
                value={slug}
                aria-invalid={!!slugProblem}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value.toLowerCase());
                }}
              />
            </div>
            <span className={slugProblem ? 'text-[13px] text-destructive' : 'text-[13px] text-muted-foreground'}>
              {slugProblem ??
                'The link people use to open your house church landing page. Changing it later breaks old links and printed QR codes, so choose it with care.'}
            </span>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">First admins</legend>
            {admins.map((a, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: editable rows
              <div key={i} className="grid grid-cols-2 gap-2 rounded-md border p-2.5">
                <Input
                  aria-label="First name"
                  placeholder="First name"
                  value={a.firstName}
                  onChange={(e) => setAdmin(i, 'firstName', e.target.value)}
                />
                <Input
                  aria-label="Last name"
                  placeholder="Last name"
                  value={a.lastName}
                  onChange={(e) => setAdmin(i, 'lastName', e.target.value)}
                />
                <div className="col-span-2 flex gap-2">
                  <Input
                    aria-label="Email"
                    type="email"
                    placeholder="Email"
                    value={a.email}
                    onChange={(e) => setAdmin(i, 'email', e.target.value)}
                  />
                  {admins.length > 1 ? (
                    <button
                      type="button"
                      aria-label="Remove admin"
                      className="rounded-md p-2 hover:bg-muted"
                      onClick={() => setAdmins(admins.filter((_, j) => j !== i))}
                    >
                      <X className="size-4" />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => setAdmins([...admins, { firstName: '', lastName: '', email: '' }])}
            >
              <Plus /> Another admin
            </Button>
          </fieldset>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-[13px] font-medium">Tools to switch on</legend>
            {(mods.data ?? [])
              .filter((m) => m.id !== 'people')
              .map(({ id: m, mode }) => (
                <label key={m} className="flex min-h-9 items-center gap-2.5">
                  <Checkbox
                    checked={picked.includes(m)}
                    onCheckedChange={(v) => setPicked(v === true ? [...picked, m] : picked.filter((x) => x !== m))}
                  />
                  <span>
                    {label(m)}
                    <NotLiveNote mode={mode} />
                  </span>
                </label>
              ))}
            <span className="text-[13px] text-muted-foreground">People and Admin are always on.</span>
          </fieldset>
        </form>
      </SheetContent>
    </Sheet>
  );
}

export function ChurchSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['church', 'get'], queryFn: () => kernel.church.get() });
  const [name, setName] = useState('');
  const [ccli, setCcli] = useState('');
  const [usage, setUsage] = useState('');
  const [tz, setTz] = useState('America/Chicago');
  useEffect(() => {
    if (q.data) {
      setName(q.data.name);
      setCcli(q.data.ccliLicenseNo ?? '');
      setUsage(q.data.usageLine);
      setTz(q.data.timezone);
    }
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => kernel.church.update({ name, ccliLicenseNo: ccli || null, usageLine: usage, timezone: tz }),
    onSuccess: () => {
      // The time zone changes dates and times on every screen.
      qc.invalidateQueries();
      toast('Saved');
    },
    onError: (e) => toast(errText(e)),
  });
  const usageText = usage.replace(/\{church name\}/gi, name || 'your church');
  return (
    <AdminFrame church>
      <PageHeader title="Church settings" description="Shared by every house church. House church admins cannot change these." />
      <div className="grid gap-4 min-[900px]:grid-cols-2">
        <Card title="Church">
          <form
            className="grid gap-4 p-4 pt-2 sm:p-5 sm:pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ch-name">Church name</Label>
              <Input id="ch-name" required value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Time zone</Label>
              <Select
                aria-label="Time zone"
                value={tz}
                onValueChange={setTz}
                options={[...new Set([tz, ...zones()])].map((z) => ({ value: z, label: z }))}
              />
              <span className="text-[13px] text-muted-foreground">
                Meeting times, dates and emails in every house church use this time zone.
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ch-ccli">CCLI license number</Label>
              <Input id="ch-ccli" inputMode="numeric" value={ccli} onChange={(e) => setCcli(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ch-usage">Usage line</Label>
              <Textarea id="ch-usage" value={usage} onChange={(e) => setUsage(e.target.value)} />
              <span className="text-[13px] text-muted-foreground">Use {'{church name}'} to insert the name.</span>
            </div>
            <div>
              <Button type="submit" disabled={save.isPending}>
                Save
              </Button>
            </div>
          </form>
        </Card>
        <Card title="Song footer preview" description="How every song page and shared image ends." className="self-start">
          <p className="mx-4 mb-4 rounded-md bg-muted p-3 text-[13px] sm:mx-5">
            © 2011 Thankyou Music, Said And Done Music · CCLI Song #6016351{' '}
            {ccli ? `CCLI License #${ccli}` : <em>CCLI License # (not set)</em>} · {usageText}
          </p>
        </Card>
      </div>
    </AdminFrame>
  );
}

export function ChurchAdmins() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['church', 'admins'], queryFn: () => kernel.church.admins() });
  const people = useQuery({ queryKey: ['admin', 'accounts'], queryFn: () => kernel.accounts.list(), retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ['church', 'admins'] });
  const add = useMutation({
    mutationFn: (personId: string) => kernel.church.addAdmin({ personId }),
    onSuccess: () => {
      refresh();
      toast('Church admin added');
    },
    onError: (e) => toast(errText(e)),
  });
  const remove = useMutation({
    mutationFn: (personId: string) => kernel.church.removeAdmin({ personId }),
    onSuccess: (_r, id) => {
      refresh();
      toast('Church admin removed', { action: { label: 'Undo', onClick: () => add.mutate(id) } });
    },
  });
  const admins = q.data ?? [];
  return (
    <AdminFrame church>
      <PageHeader title="Church admins" description="People who can manage every house church and the church settings." />
      <Card>
        <div className="p-2">
          {admins.map((a) => (
            <div key={a.id} className="flex items-center gap-2.5 px-3 py-2">
              <Avatar person={a} size={32} />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{a.name}</div>
                <div className="truncate text-[13px] text-muted-foreground">{a.email}</div>
              </div>
              {admins.length > 1 ? (
                <Button size="sm" variant="ghost" onClick={() => remove.mutate(a.id)}>
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
        </div>
        {people.data ? (
          <div className="border-t p-4 sm:p-5">
            <Label className="mb-1.5 block">Add a church admin</Label>
            <PersonSelect
              value={null}
              placeholder="Choose a person"
              exclude={admins.map((a) => a.id)}
              onChange={(id) => id && add.mutate(id)}
            />
          </div>
        ) : null}
      </Card>
    </AdminFrame>
  );
}
