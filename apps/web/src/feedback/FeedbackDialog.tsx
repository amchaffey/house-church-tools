import { Button, Checkbox, Dialog, DialogContent, cn } from '@hct/ui';
import { useMutation } from '@tanstack/react-query';
import { Check, ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { kernel } from '../lib.ts';
import { blobToBase64, captureScreen, fileToJpeg } from './capture.ts';
import { type FeedbackKind, collectContext } from './context.ts';

const KINDS: { key: FeedbackKind; label: string; title: string; prompt: string; placeholder: string }[] = [
  {
    key: 'bug',
    label: "Something's broken",
    title: 'Report a problem',
    prompt: 'Tell us what happened',
    placeholder: 'What were you trying to do, and what happened instead?',
  },
  { key: 'idea', label: 'Idea', title: 'Send an idea', prompt: 'Tell us your idea', placeholder: 'What would you like to be able to do?' },
  {
    key: 'question',
    label: 'Question',
    title: 'Ask a question',
    prompt: 'What would you like to know?',
    placeholder: 'What are you wondering about?',
  },
];
const MIN = 10;
const MAX = 5000;

interface Shot {
  blob: Blob;
  url: string;
  source: 'screen' | 'file';
}

/** The "Report a problem" dialog (full screen on phones). Loaded only when someone opens it, and so is the screenshot library. */
export default function FeedbackDialog(props: {
  initialKind: FeedbackKind;
  firstName: string;
  pathname: string;
  pattern: string;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(props.initialKind);
  const [body, setBody] = useState('');
  const [include, setInclude] = useState(props.initialKind === 'bug');
  const [shot, setShot] = useState<Shot | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [captureFailed, setCaptureFailed] = useState(false);
  const [big, setBig] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // What the screen looked like when the dialog opened: captured once, even if the person navigates meanwhile.
  const opened = useRef(collectContext(props.pathname, props.pattern));
  const triedCapture = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const k = KINDS.find((x) => x.key === kind)!;

  const setPicture = (blob: Blob, source: Shot['source']) =>
    setShot((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return { blob, source, url: URL.createObjectURL(blob) };
    });
  const current = useRef<Shot | null>(null);
  current.current = shot;
  useEffect(
    () => () => {
      if (current.current) URL.revokeObjectURL(current.current.url);
    },
    [],
  );

  // Take the picture once when it is wanted (after the help sheet, if it was open, has slid away).
  useEffect(() => {
    if (!include || shot || triedCapture.current) return;
    triedCapture.current = true;
    setCapturing(true);
    const t = setTimeout(() => {
      captureScreen()
        .then((b) => setPicture(b, 'screen'))
        .catch(() => {
          setCaptureFailed(true);
          setInclude(false);
        })
        .finally(() => setCapturing(false));
    }, 350);
    return () => clearTimeout(t);
  }, [include, shot]);

  const attach = async (file: Blob | null | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      setPicture(await fileToJpeg(file), 'file');
      setInclude(true);
      setCaptureFailed(false);
      setProblem(null);
    } catch {
      setProblem("We couldn't use that picture. Try a different one.");
    }
  };

  const send = useMutation({
    mutationFn: async () => {
      const image = include && shot ? await blobToBase64(shot.blob) : undefined;
      return kernel.feedback.submit({ kind, body: body.trim(), ...(image ? { image } : {}), context: opened.current });
    },
    onSuccess: () => setDone(true),
    onError: (e) => {
      const err = e as { code?: string; message?: string };
      setProblem(
        err.code === 'TOO_MANY_REQUESTS' || err.code === 'BAD_REQUEST'
          ? (err.message ?? 'That did not go through.')
          : "We couldn't send that. Check your connection and try again.",
      );
    },
  });

  const long = body.trim().length;
  const ready = long >= MIN && long <= MAX && !send.isPending && !(include && capturing);

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent
        title={done ? 'Report sent' : k.title}
        className="max-w-[480px] max-[639px]:inset-0 max-[639px]:top-0 max-[639px]:left-0 max-[639px]:h-dvh max-[639px]:max-h-none max-[639px]:w-screen max-[639px]:max-w-none max-[639px]:translate-x-0 max-[639px]:translate-y-0 max-[639px]:overflow-y-auto max-[639px]:rounded-none max-[639px]:border-0 sm:max-h-[90dvh] sm:overflow-y-auto"
      >
        {done ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center" role="status">
            <span className="grid size-11 place-items-center rounded-full bg-[var(--success-bg)] text-[var(--success)]">
              <Check className="size-5" />
            </span>
            <h2 className="text-[18px] font-semibold">Thanks{props.firstName ? `, ${props.firstName}` : ''}. We got it.</h2>
            <p className="text-[13px] text-muted-foreground">We'll look at it soon.</p>
            <Button className="mt-2" onClick={props.onClose}>
              Done
            </Button>
          </div>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) send.mutate();
            }}
            onPaste={(e) => {
              const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'));
              if (f) {
                e.preventDefault();
                void attach(f);
              }
            }}
          >
            <div>
              <span id="fb-kind" className="mb-1.5 block text-[13.5px] font-semibold">
                What's this about?
              </span>
              <div role="radiogroup" aria-labelledby="fb-kind" className="flex gap-[3px] rounded-lg border bg-muted p-[3px]">
                {KINDS.map((x) => (
                  <button
                    key={x.key}
                    type="button"
                    role="radio"
                    aria-checked={kind === x.key}
                    onClick={() => setKind(x.key)}
                    className={cn(
                      'flex-1 rounded-md px-1.5 py-1.5 text-[13.5px] font-medium whitespace-nowrap text-muted-foreground transition',
                      kind === x.key && 'bg-card text-foreground shadow-sm',
                    )}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="fb-body" className="mb-1.5 block text-[13.5px] font-semibold">
                {k.prompt}
              </label>
              <textarea
                id="fb-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={k.placeholder}
                maxLength={MAX}
                rows={5}
                autoFocus
                className="min-h-[110px] w-full resize-y rounded-lg border bg-card px-3 py-2.5 text-[15px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              />
              {long > 0 && long < MIN ? (
                <p className="mt-1 text-[12.5px] text-muted-foreground">A few more words, please (at least {MIN} characters).</p>
              ) : null}
            </div>
            <div className="grid gap-2">
              <div className="flex items-center gap-3">
                <Checkbox
                  id="fb-pic"
                  checked={include}
                  onCheckedChange={(c) => {
                    setInclude(c === true);
                    if (c === true) setCaptureFailed(false);
                  }}
                />
                <label htmlFor="fb-pic" className="flex-1 text-[14px]">
                  {shot?.source === 'file' ? 'Include this picture' : 'Include a picture of this screen'}
                </label>
                {include && capturing ? <span className="text-[12.5px] text-muted-foreground">Taking the picture…</span> : null}
                {include && shot && !big ? (
                  <button
                    type="button"
                    onClick={() => setBig(true)}
                    aria-label="View the picture larger"
                    className="shrink-0 overflow-hidden rounded-md border"
                  >
                    <img src={shot.url} alt="What will be sent with your report" className="h-[52px] w-[76px] object-cover object-top" />
                  </button>
                ) : null}
              </div>
              {include && shot && big ? (
                <button
                  type="button"
                  onClick={() => setBig(false)}
                  aria-label="Make the picture smaller"
                  className="overflow-hidden rounded-md border"
                >
                  <img src={shot.url} alt="What will be sent with your report" className="w-full" />
                </button>
              ) : null}
              {captureFailed ? (
                <p className="text-[12.5px] text-muted-foreground">
                  We couldn't take a picture of this screen. You can still send your report, or attach a picture.
                </p>
              ) : null}
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const input = e.target;
                  void attach(input.files?.[0]).then(() => {
                    input.value = '';
                  });
                }}
              />
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex items-center gap-1.5 justify-self-start text-[13px] font-medium text-primary hover:underline"
              >
                <ImagePlus className="size-4" /> Attach a different picture
              </button>
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              Sent to the people who build this app, with your name and the page you were on.
            </p>
            {problem ? (
              <p role="alert" className="text-[13px] text-destructive">
                {problem}
              </p>
            ) : null}
            <div className="flex justify-end gap-2 max-[639px]:mt-auto">
              <Button type="button" variant="outline" onClick={props.onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!ready}>
                {send.isPending ? 'Sending…' : 'Send'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
