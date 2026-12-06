import { useModuleUis } from '@hct/kernel-sdk/client';
import { Badge, Button, Input, Label, PageHeader, Sheet, SheetContent, Switch, Textarea, ToolIcon, toast } from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { kernel } from '../lib.ts';
import { AdminFrame, Card, errText } from './common.tsx';

type EmailRow = Awaited<ReturnType<typeof kernel.emails.list>>[number];
const KERNEL_LABEL: Record<string, string> = { identity: 'Accounts', meetings: 'Meetings' };

export function Emails() {
  const qc = useQueryClient();
  const uis = useModuleUis();
  const q = useQuery({ queryKey: ['admin', 'emails'], queryFn: () => kernel.emails.list() });
  const smtp = useQuery({ queryKey: ['admin', 'smtp'], queryFn: () => kernel.emails.smtpConfigured() });
  const [editing, setEditing] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: (v: { key: string; enabled: boolean }) => kernel.emails.update(v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'emails'] }),
    onError: (e) => toast(errText(e)),
  });
  const test = useMutation({
    mutationFn: () => kernel.emails.sendTest({ key: 'identity.invite', props: { url: window.location.origin } }),
    onSuccess: (r) =>
      toast(
        r[0]?.status === 'console'
          ? 'Test printed to the server log (no mailbox set up)'
          : r[0]?.status === 'sent'
            ? 'Test sent to you'
            : r[0]?.status === 'failed'
              ? `Test failed: ${r[0]?.error ?? 'unknown error'}`
              : `Test: ${r[0]?.status ?? 'done'}`,
      ),
    onError: (e) => toast(errText(e)),
  });
  const groups = new Map<string, EmailRow[]>();
  for (const e of q.data ?? []) groups.set(e.module, [...(groups.get(e.module) ?? []), e]);
  const sent = (q.data ?? []).reduce((n, e) => n + e.sent30d, 0);
  const row = q.data?.find((e) => e.key === editing);

  return (
    <AdminFrame>
      <PageHeader title="Emails" description="Every email the app sends. Each tool adds its own emails to this list." />
      <div className="grid gap-4 min-[900px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card title="Every email the app sends" description="Turn one off, change when it goes out, or edit its wording.">
          <div className="mt-2">
            {[...groups.entries()].map(([mod, list]) => {
              const ui = uis.find((m) => m.id === mod)?.ui.tile;
              return (
                <div key={mod}>
                  <div className="flex items-center gap-2.5 bg-muted px-4 py-2.5 text-[14px] font-semibold sm:px-5">
                    {ui ? (
                      <ToolIcon hue={ui.hue} icon={ui.icon} size={24} />
                    ) : (
                      <ToolIcon hue="slate" icon={mod === 'identity' ? Users : Mail} size={24} />
                    )}
                    {ui?.label ?? KERNEL_LABEL[mod] ?? mod.replace(/^./, (c) => c.toUpperCase())}
                  </div>
                  {list.map((e) => (
                    <div key={e.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-t px-4 py-3 sm:px-5">
                      <div className="min-w-0">
                        <div className="font-medium">{e.name}</div>
                        <div className="text-[13px] text-muted-foreground">
                          {e.config.timing ?? e.defaultTiming ?? e.trigger}
                          {e.sent30d ? ` · ${e.sent30d} sent in 30 days` : ''}
                        </div>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setEditing(e.key)}>
                        Edit
                      </Button>
                      {e.locked ? (
                        <Badge>Always on</Badge>
                      ) : (
                        <label className="flex items-center gap-2 text-[13px]">
                          <Switch
                            checked={e.enabled}
                            onCheckedChange={(v) => toggle.mutate({ key: e.key, enabled: v })}
                            aria-label={`${e.name} on`}
                          />
                          On
                        </label>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </Card>
        <Card title="Sending mailbox" className="self-start">
          <div className="grid gap-3 p-4 pt-2 text-[14px] sm:p-5 sm:pt-2">
            <div>
              {smtp.data?.configured ? (
                <Badge variant="success">Mailbox connected</Badge>
              ) : (
                <Badge variant="warning">No mailbox set up</Badge>
              )}
            </div>
            <p className="text-muted-foreground">
              {smtp.data?.configured
                ? 'Emails go out through the church mailbox set on the server.'
                : 'Emails are saved in the outbox and printed in the server log until email (SMTP) settings are added on the server.'}
            </p>
            <div>
              <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending}>
                Send a test to me
              </Button>
            </div>
            <p className="text-[13px] text-muted-foreground">Last 30 days: {sent} sent.</p>
          </div>
        </Card>
      </div>
      <EmailSheet row={row} onClose={() => setEditing(null)} />
    </AdminFrame>
  );
}

function EmailSheet({ row, onClose }: { row: EmailRow | undefined; onClose: () => void }) {
  const qc = useQueryClient();
  const [timing, setTiming] = useState('');
  const [subject, setSubject] = useState('');
  const [opening, setOpening] = useState('');
  const [preview, setPreview] = useState<{ html: string; subject: string; error?: string } | null>(null);
  useEffect(() => {
    if (!row) return;
    setTiming(row.config.timing ?? row.defaultTiming ?? '');
    setSubject(row.config.subject ?? row.defaultSubject);
    setOpening(row.config.opening ?? row.defaultOpening);
    setPreview(null);
  }, [row]);
  // live preview, debounced
  useEffect(() => {
    if (!row) return;
    const t = setTimeout(() => {
      kernel.emails
        .preview({ key: row.key, subject, opening })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 350);
    return () => clearTimeout(t);
  }, [row, subject, opening]);
  const save = useMutation({
    mutationFn: () => kernel.emails.update({ key: row?.key as string, subject, opening, timing }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'emails'] });
      toast('Saved');
      onClose();
    },
    onError: (e) => toast(errText(e)),
  });
  const test = useMutation({
    mutationFn: () => kernel.emails.sendTest({ key: row?.key as string, subject, opening }),
    onSuccess: (r) =>
      toast(
        r[0]?.status === 'console'
          ? 'Test printed to the server log'
          : r[0]?.status === 'sent'
            ? 'Test sent to you'
            : r[0]?.status === 'failed'
              ? `Test failed: ${r[0]?.error ?? 'unknown error'}`
              : `Test: ${r[0]?.status ?? 'done'}`,
      ),
    onError: (e) => toast(errText(e)),
  });
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      {row ? (
        <SheetContent
          className="sm:max-w-[640px]"
          title={row.name}
          description={row.trigger}
          footer={
            <>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => save.mutate()} disabled={save.isPending}>
                Save
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="e-timing">When it sends</Label>
              <Input id="e-timing" value={timing} onChange={(e) => setTiming(e.target.value)} placeholder={row.trigger} />
              <span className="text-[13px] text-muted-foreground">
                This description appears in the list of emails. The tool that sends the email decides the exact time.
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="e-subject">Subject</Label>
              <Input id="e-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="e-opening">Opening line</Label>
              <Textarea id="e-opening" value={opening} onChange={(e) => setOpening(e.target.value)} />
            </div>
            <p className="text-[13px] text-muted-foreground">
              Items in braces are filled in automatically{row.variables.length ? `: ${row.variables.map((v) => `{${v}}`).join(', ')}` : ''}.
              Buttons, details and the footer are fixed so every email looks the same.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSubject(row.defaultSubject);
                  setOpening(row.defaultOpening);
                  setTiming(row.defaultTiming ?? '');
                }}
              >
                Reset to default
              </Button>
              <Button size="sm" variant="outline" onClick={() => test.mutate()} disabled={test.isPending}>
                Send a test to me
              </Button>
            </div>
            <div>
              <div className="mb-1 text-[13px] font-semibold">Preview{preview?.subject ? `: ${preview.subject}` : ''}</div>
              {preview?.error ? (
                <p className="text-[13px] text-muted-foreground">{preview.error}</p>
              ) : (
                <iframe
                  title="Email preview"
                  sandbox=""
                  srcDoc={preview?.html ?? ''}
                  className="h-[420px] w-full rounded-md border bg-white"
                />
              )}
            </div>
          </div>
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
