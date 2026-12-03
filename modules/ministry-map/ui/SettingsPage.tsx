import { useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, PageHeader, Select, Switch, toast } from '@hct/ui';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { HEAT_COLORS, type HeatColor, type MapData, MinistryMapSettings, personName } from '../shared/index.ts';
import { HEAT_HEX } from '../shared/graph.ts';
import { client, orpc } from './api.ts';
import { errorText } from './format.ts';

function useAct() {
  const qc = useQueryClient();
  return async (fn: () => Promise<unknown>, ok = 'Saved') => {
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: orpc.map.get.key() });
      toast(ok);
    } catch (e) {
      toast(errorText(e));
    }
  };
}

function Tiers({ data }: { data: MapData }) {
  const act = useAct();
  const [newName, setNewName] = useState('');
  const move = (i: number, d: -1 | 1) => {
    const ids = data.tiers.map((t) => t.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void act(() => client.config.reorderTiers({ ids }), 'Order saved');
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tiers</CardTitle>
        <p className="text-[14px] text-muted-foreground">
          Top to bottom on the map. A tier that holds groups draws D-Group boxes. A tier that counts as overlooked lists people with no
          connection.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {data.tiers.map((t, i) => (
          <TierRow
            key={`${t.id}:${t.name}:${t.description}:${t.holdsGroups}:${t.overlooked}`}
            tier={t}
            index={i}
            count={data.tiers.length}
            move={move}
            act={act}
          />
        ))}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            void act(async () => {
              await client.config.saveTier({ name: newName, description: '', holdsGroups: false, overlooked: true });
              setNewName('');
            }, 'Tier added');
          }}
        >
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New tier name" aria-label="New tier name" />
          <Button type="submit" variant="outline" disabled={!newName.trim()}>
            <Plus /> Add tier
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function TierRow({
  tier,
  index,
  count,
  move,
  act,
}: {
  tier: MapData['tiers'][number];
  index: number;
  count: number;
  move: (i: number, d: -1 | 1) => void;
  act: ReturnType<typeof useAct>;
}) {
  const [name, setName] = useState(tier.name);
  const [desc, setDesc] = useState(tier.description);
  const save = (patch: Partial<{ holdsGroups: boolean; overlooked: boolean }> = {}) =>
    act(() =>
      client.config.saveTier({
        id: tier.id,
        name,
        description: desc,
        holdsGroups: tier.holdsGroups,
        overlooked: tier.overlooked,
        ...patch,
      }),
    );
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <div className="flex flex-col">
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={`Move ${tier.name} up`}
            disabled={index === 0}
            onClick={() => move(index, -1)}
          >
            <ArrowUp />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={`Move ${tier.name} down`}
            disabled={index === count - 1}
            onClick={() => move(index, 1)}
          >
            <ArrowDown />
          </Button>
        </div>
        <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name.trim() && name !== tier.name && save()}
            aria-label="Tier name"
          />
          <Input
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            onBlur={() => desc !== tier.description && save()}
            aria-label="Tier description"
            placeholder="One-line description"
          />
        </div>
        <Button
          size="icon"
          variant="ghost"
          aria-label={`Delete ${tier.name}`}
          onClick={() => act(() => client.config.deleteTier({ id: tier.id }), 'Tier deleted')}
        >
          <Trash2 />
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2 pl-9 text-[14px]">
        <label className="flex items-center gap-2">
          <Switch checked={tier.holdsGroups} onCheckedChange={(v) => save({ holdsGroups: v })} aria-label="Holds D-Groups" /> Holds D-Groups
        </label>
        <label className="flex items-center gap-2">
          <Switch checked={tier.overlooked} onCheckedChange={(v) => save({ overlooked: v })} aria-label="Counts as overlooked" /> Counts as
          overlooked
        </label>
      </div>
    </div>
  );
}

function Groups({ data }: { data: MapData }) {
  const act = useAct();
  const labels = Object.entries(data.settings.split.labels);
  const [name, setName] = useState('');
  const [split, setSplit] = useState(labels[0]?.[0] ?? '');
  const people = [...data.people].sort((a, b) => personName(a).localeCompare(personName(b)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>D-Groups</CardTitle>
        <p className="text-[14px] text-muted-foreground">
          Each group belongs to one split value. Its leader is the disciple-maker of everyone in it. Deleting a group moves its members to
          Unassigned.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {data.groups.map((g) => (
          <GroupRow key={`${g.id}:${g.name}:${g.splitValue}:${g.leaderPersonId}`} group={g} labels={labels} people={people} act={act} />
        ))}
        {data.groups.length === 0 ? <p className="text-[14px] text-muted-foreground">No D-Groups yet.</p> : null}
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void act(async () => {
              await client.config.saveGroup({ name, splitValue: split, leaderPersonId: null });
              setName('');
            }, 'D-Group added');
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New D-Group name" aria-label="New D-Group name" />
          <div className="sm:w-44">
            <Select
              aria-label="Split value"
              value={split || undefined}
              onValueChange={setSplit}
              options={labels.map(([v, l]) => ({ value: v, label: l }))}
              placeholder="Split"
            />
          </div>
          <Button type="submit" variant="outline" disabled={!name.trim() || !split}>
            <Plus /> Add group
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function GroupRow({
  group,
  labels,
  people,
  act,
}: {
  group: MapData['groups'][number];
  labels: [string, string][];
  people: MapData['people'];
  act: ReturnType<typeof useAct>;
}) {
  const [name, setName] = useState(group.name);
  const save = (patch: Partial<{ splitValue: string; leaderPersonId: string | null }> = {}) =>
    act(() =>
      client.config.saveGroup({ id: group.id, name, splitValue: group.splitValue, leaderPersonId: group.leaderPersonId, ...patch }),
    );
  return (
    <div className="grid items-center gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_9rem_12rem_auto]">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name !== group.name && save()}
        aria-label="D-Group name"
      />
      <Select
        aria-label="Split value"
        value={group.splitValue}
        onValueChange={(v) => save({ splitValue: v })}
        options={labels.map(([v, l]) => ({ value: v, label: l }))}
      />
      <Select
        aria-label="Leader"
        value={group.leaderPersonId ?? 'none'}
        onValueChange={(v) => save({ leaderPersonId: v === 'none' ? null : v })}
        options={[
          { value: 'none', label: 'No leader' },
          ...people
            .filter((p) => p.splitValue === group.splitValue || p.id === group.leaderPersonId)
            .map((p) => ({ value: p.id, label: personName(p) })),
        ]}
      />
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Delete ${group.name}`}
        onClick={() => act(() => client.config.deleteGroup({ id: group.id }), 'D-Group deleted')}
      >
        <Trash2 />
      </Button>
    </div>
  );
}

function General({ settings }: { settings: MinistryMapSettings }) {
  const act = useAct();
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [settings]);
  const labels = Object.entries(s.split.labels);
  const setLabels = (rows: [string, string][]) => setS({ ...s, split: { ...s.split, labels: Object.fromEntries(rows) } });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Split and heat</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div>
          <Label htmlFor="mm-field">Split field</Label>
          <p className="mb-1 text-[13px] text-muted-foreground">
            The Directory field the map splits on. Use gender, or the key of a custom field.
          </p>
          <Input
            id="mm-field"
            value={s.split.field}
            onChange={(e) => setS({ ...s, split: { ...s.split, field: e.target.value } })}
            className="sm:max-w-xs"
          />
        </div>
        <div>
          <Label>Values and labels</Label>
          <div className="flex flex-col gap-2">
            {labels.map(([k, v], i) => (
              <div key={`${i}`} className="flex gap-2">
                <Input
                  value={k}
                  aria-label="Value in the Directory"
                  onChange={(e) => setLabels(labels.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))}
                  className="sm:max-w-40"
                />
                <Input
                  value={v}
                  aria-label="Label on the map"
                  onChange={(e) => setLabels(labels.map((r, j) => (j === i ? [r[0], e.target.value] : r)))}
                />
                <Button size="icon" variant="ghost" aria-label="Remove value" onClick={() => setLabels(labels.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button size="sm" variant="outline" className="self-start" onClick={() => setLabels([...labels, ['', '']])}>
              <Plus /> Add value
            </Button>
          </div>
        </div>
        <div>
          <Label>Heat colours</Label>
          <p className="mb-1 text-[13px] text-muted-foreground">
            A person gets the colour of the highest step their link count reaches. Counts are disciple links plus this session's
            connections.
          </p>
          <div className="flex flex-col gap-2">
            {s.heat.map((h, i) => (
              <div key={`${i}`} className="flex items-center gap-2">
                <span className="size-6 shrink-0 rounded-full" style={{ background: HEAT_HEX[h.color].light }} />
                <span className="text-[14px] text-muted-foreground">From</span>
                <Input
                  type="number"
                  min={0}
                  value={h.min}
                  aria-label="Minimum links"
                  className="w-20"
                  onChange={(e) =>
                    setS({ ...s, heat: s.heat.map((x, j) => (j === i ? { ...x, min: Math.max(0, Number(e.target.value) || 0) } : x)) })
                  }
                />
                <div className="w-44">
                  <Select
                    aria-label="Colour"
                    value={h.color}
                    onValueChange={(v) => setS({ ...s, heat: s.heat.map((x, j) => (j === i ? { ...x, color: v as HeatColor } : x)) })}
                    options={HEAT_COLORS.map((c) => ({ value: c, label: c.replace('-', ' ') }))}
                  />
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Remove step"
                  disabled={s.heat.length < 2}
                  onClick={() => setS({ ...s, heat: s.heat.filter((_, j) => j !== i) })}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => setS({ ...s, heat: [...s.heat, { min: (s.heat.at(-1)?.min ?? 0) + 1, color: 'red' }] })}
            >
              <Plus /> Add step
            </Button>
          </div>
        </div>
        <div>
          <Label>Lines when the map opens</Label>
          <div className="sm:w-56">
            <Select
              aria-label="Lines"
              value={s.linesDefault}
              onValueChange={(v) => setS({ ...s, linesDefault: v as 'hidden' | 'shown' })}
              options={[
                { value: 'hidden', label: 'Hidden' },
                { value: 'shown', label: 'Shown' },
              ]}
            />
          </div>
        </div>
        <div>
          <Label htmlFor="mm-actions">Actions in the side panel</Label>
          <p className="mb-1 text-[13px] text-muted-foreground">
            Other tools' person actions to show, separated by commas. Default: prayer.request.
          </p>
          <Input
            id="mm-actions"
            value={s.personActions.join(', ')}
            onChange={(e) =>
              setS({
                ...s,
                personActions: e.target.value
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean),
              })
            }
          />
        </div>
        <Button className="self-start" onClick={() => act(() => client.config.saveSettings(s))}>
          Save
        </Button>
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const q = useQuery(orpc.map.get.queryOptions({ input: { sessionId: null } }));
  if (!q.data) return <div className="p-6 text-muted-foreground">Loading…</div>;
  return (
    <div className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:pl-2">
      <PageHeader title="Settings" description="Tiers, D-Groups, how the map splits, and the heat scale." />
      <div className="flex max-w-3xl flex-col gap-6">
        <Tiers data={q.data} />
        <Groups data={q.data} />
        <General settings={q.data.settings} />
      </div>
    </div>
  );
}
