import { Link, defineModuleUi, useCan, useQuery } from '@hct/kernel-sdk/client';
import type { SidebarItem } from '@hct/kernel-sdk/client';
import { Button } from '@hct/ui';
import { Settings as Cog, Square, SquareStack } from 'lucide-react';
import { useState } from 'react';
import { orpc } from './api.ts';
import { Home } from './Home.tsx';
import { StageChip, StartDialog } from './parts.tsx';
import { Settings } from './Settings.tsx';
import { TrackPage } from './Track.tsx';

function Status() {
  const q = useQuery(orpc.list.queryOptions({ input: { includeLaunched: false } }));
  if (!q.data) return <>Your tracks</>;
  return <>{q.data.length === 1 ? '1 active track' : `${q.data.length} active tracks`}</>;
}

/** Contribution to pipeline.focus.added.followups. */
function Followup(props: {
  person: { type: string; id: string };
  focus: { type: string; id: string };
  label: string;
  mode: 'added' | 'detail';
}) {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const track = useQuery(orpc.focusTrack.queryOptions({ input: { focusId: props.focus.id } }));
  const dialog = (
    <StartDialog
      open={open}
      onOpenChange={setOpen}
      discipleId={props.person.id}
      skillRef={props.focus}
      skillLabel={props.label}
      onStarted={() => {
        setOpen(false);
        track.refetch();
        setDismissed(true);
      }}
    />
  );
  if (props.mode === 'added') {
    if (dismissed || (track.data && track.data.status !== 'closed')) return track.data ? <p>Square started.</p> : null;
    return (
      <div className="rounded-md border p-3">
        <p className="font-medium">Track this with a Discipleship Square?</p>
        <div className="mt-2 flex gap-2">
          <Button onClick={() => setOpen(true)}>Yes</Button>
          <Button variant="ghost" onClick={() => setDismissed(true)}>
            Not now
          </Button>
        </div>
        {dialog}
      </div>
    );
  }
  if (track.isLoading) return null;
  const t = track.data;
  if (t?.status === 'launched') {
    return (
      <Link to={`/square/tracks/${t.id}`} className="inline-flex items-center gap-2 self-start">
        Square: <StageChip stage={4} name="Launched" />
      </Link>
    );
  }
  if (t?.status === 'active') {
    return (
      <Link to={`/square/tracks/${t.id}`} className="inline-flex items-center gap-2 self-start">
        Square: <StageChip stage={t.stage} />
      </Link>
    );
  }
  return (
    <>
      <Button variant="link" className="h-auto self-start p-0" onClick={() => setOpen(true)}>
        Start a Square
      </Button>
      {dialog}
    </>
  );
}

function StartForPerson({ person }: { person: { type: string; id: string } }) {
  const [open, setOpen] = useState(false);
  if (person.type !== 'core.person') return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Square /> Start a Square
      </Button>
      <StartDialog open={open} onOpenChange={setOpen} discipleId={person.id} />
    </>
  );
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'plum', icon: Square, label: 'Discipleship Square', Status },
  routes: [
    { path: '/', component: Home },
    { path: '/tracks/$id', component: TrackPage },
    { path: '/settings', component: Settings, permission: 'square.settings.manage' },
  ],
  sidebar: (): SidebarItem[] => {
    const { can } = useCan();
    return [
      { key: 'home', label: 'My squares', to: '/square', icon: SquareStack, exact: true },
      ...(can('square.settings.manage') ? [{ key: 'settings', label: 'Settings', to: '/square/settings', icon: Cog }] : []),
    ];
  },
  slots: {
    'person.actions': ({ person }) => <StartForPerson person={person} />,
    'pipeline.focus.added.followups': (p) => <Followup {...p} />,
  },
});
