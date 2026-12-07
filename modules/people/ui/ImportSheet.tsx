import { sendWelcomeInvite, useCan, useMutation, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Checkbox, Label, Sheet, SheetContent, toast } from '@hct/ui';
import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { csvToImportRows, parseCsv } from '../shared/csv.ts';
import type { ImportReport, ImportRow } from '../shared/index.ts';
import { client, orpc } from './api.ts';

/** One-time import of the Directory sheet (first, last, phone, email, address, birthday). Preview first, then add. */
export function ImportSheet(props: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const canInvite = useCan().can('admin.manage');
  const [invite, setInvite] = useState(false);
  const [inviteResult, setInviteResult] = useState<{ sent: number; failed: number } | null>(null);

  const reset = () => {
    setRows(null);
    setReport(null);
    setNotes([]);
    setError(null);
    setFileName('');
    setDone(false);
    setInvite(false);
    setInviteResult(null);
  };

  const preview = useMutation({
    mutationFn: (r: ImportRow[]) => client.importCsv({ rows: r, dryRun: true }),
    onSuccess: setReport,
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not read the file'),
  });
  const run = useMutation({
    mutationFn: async () => {
      const r = await client.importCsv({ rows: rows ?? [], dryRun: false });
      if (!invite || !canInvite) return { report: r, invites: null };
      // One at a time, so a failure for one address costs only that person's invite. A refusal that applies to every
      // person (no permission, signed out) stops the loop instead of failing the same way hundreds of times.
      let sent = 0;
      let failed = 0;
      for (const id of r.invitable) {
        try {
          await sendWelcomeInvite(id);
          sent++;
        } catch (e) {
          const code = (e as { code?: string } | null)?.code;
          if (code === 'FORBIDDEN' || code === 'UNAUTHORIZED') {
            failed = r.invitable.length - sent;
            break;
          }
          failed++;
        }
      }
      return { report: r, invites: { sent, failed } };
    },
    onSuccess: ({ report: r, invites }) => {
      setReport(r);
      setInviteResult(invites);
      qc.invalidateQueries({ queryKey: orpc.list.key() });
      qc.invalidateQueries({ queryKey: orpc.stats.key() });
      setDone(true);
      const added = `${r.created} ${r.created === 1 ? 'person' : 'people'} added`;
      toast(invites ? `${added}, ${invites.sent} ${invites.sent === 1 ? 'invite' : 'invites'} sent` : added);
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Import failed'),
  });

  async function onFile(f: File | undefined) {
    if (!f) return;
    reset();
    setFileName(f.name);
    const { rows: r, unknown, missing } = csvToImportRows(parseCsv(await f.text()));
    if (missing.length) {
      setError(
        `The first row needs these columns: first, last (and optionally phone, email, address, birthday). Missing: ${missing.join(', ')}.`,
      );
      return;
    }
    if (r.length === 0) {
      setError('No people found in this file.');
      return;
    }
    if (unknown.length) setNotes([`These columns are ignored: ${unknown.join(', ')}.`]);
    setRows(r);
    preview.mutate(r);
  }

  return (
    <Sheet
      open={props.open}
      onOpenChange={(o) => {
        // Stay open while people are being added and invited, so the result is seen and not shown on the next open.
        if (!o && run.isPending) return;
        props.onOpenChange(o);
        if (!o) reset();
      }}
    >
      <SheetContent
        title="Import people from CSV"
        description="A one-time import from the Directory spreadsheet."
        footer={
          <>
            <Button variant="outline" disabled={run.isPending} onClick={() => props.onOpenChange(false)}>
              {done ? 'Close' : 'Cancel'}
            </Button>
            {done ? null : (
              <Button disabled={!report || report.created === 0 || run.isPending} onClick={() => run.mutate()}>
                {run.isPending ? 'Adding…' : report ? `Add ${report.created} ${report.created === 1 ? 'person' : 'people'}` : 'Add people'}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-[15px]">
            Export the sheet as CSV with the columns <b>first, last, phone, email, address, birthday</b> in the first row. People are added
            as members. Anyone already in the directory is skipped and listed below. A match is the same email, or the same name with the
            same phone or address. Birthdays can leave out the year, like 3/14.
          </p>
          <input
            ref={file}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="CSV file"
            disabled={done}
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <Button variant="outline" disabled={done} onClick={() => file.current?.click()}>
            <FileUp /> {fileName || 'Choose a CSV file'}
          </Button>
          {error ? (
            <p role="alert" className="text-[13px] text-destructive">
              {error}
            </p>
          ) : null}
          {notes.map((n) => (
            <p key={n} className="text-[13px] text-muted-foreground">
              {n}
            </p>
          ))}
          {preview.isPending ? <p className="text-muted-foreground">Checking the file…</p> : null}
          {report ? (
            <div className="flex flex-col gap-3">
              {canInvite && !done && report.withEmail > 0 ? (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="import-invite"
                    checked={invite}
                    disabled={run.isPending}
                    onCheckedChange={(v) => setInvite(v === true)}
                    className="mt-0.5"
                  />
                  <Label htmlFor="import-invite" className="font-normal leading-snug">
                    Send a welcome invite email to the {report.withEmail} new {report.withEmail === 1 ? 'person' : 'people'} with an email
                    address. It has a link to set up their sign-in. If this is off, no one gets an email. You can invite people later in
                    Admin › Accounts.
                  </Label>
                </div>
              ) : null}
              {inviteResult ? (
                <p className="text-[13px]">
                  {inviteResult.sent} {inviteResult.sent === 1 ? 'invite' : 'invites'} sent.
                  {inviteResult.failed > 0 ? (
                    <span className="text-destructive">
                      {' '}
                      {inviteResult.failed} could not be sent. In Admin › Accounts, use Resend invite on each of them.
                    </span>
                  ) : null}
                </p>
              ) : null}
              <div className="rounded-md bg-accent px-3 py-2 text-primary">
                <b className="tabular">{report.created}</b> {report.created === 1 ? 'person' : 'people'} {done ? 'added' : 'will be added'}.
                {report.duplicates.length + report.skipped.length > 0 ? (
                  <>
                    {' '}
                    <b className="tabular">{report.duplicates.length + report.skipped.length}</b> left out.
                  </>
                ) : null}
              </div>
              {report.duplicates.length > 0 ? (
                <Problems
                  title="Possible duplicates (left out)"
                  items={report.duplicates.map((d) => ({ line: d.line, text: `${d.name}, ${d.email}`, why: d.reason }))}
                />
              ) : null}
              {report.skipped.length > 0 ? (
                <Problems
                  title="Rows left out"
                  items={report.skipped.map((d) => ({ line: d.line, text: `${d.name}${d.email ? `, ${d.email}` : ''}`, why: d.reason }))}
                />
              ) : null}
              {report.warnings.length > 0 ? (
                <Problems title="Check these" items={report.warnings.map((d) => ({ line: d.line, text: d.name, why: d.message }))} />
              ) : null}
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Problems(props: { title: string; items: { line: number; text: string; why: string }[] }) {
  return (
    <div>
      <div className="mb-1 text-[13px] font-semibold">
        {props.title} <span className="tabular text-muted-foreground">({props.items.length})</span>
      </div>
      <ul className="max-h-56 divide-y overflow-y-auto rounded-md border text-[14px]">
        {props.items.map((i) => (
          <li key={`${i.line}-${i.text}`} className="px-3 py-2">
            <span className="text-muted-foreground tabular">Row {i.line}</span> · {i.text}
            <div className="text-[13px] text-muted-foreground">{i.why}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
