import { z } from 'zod';

export const StageText = z.object({
  /** "D1" */
  name: z.string().trim().min(1).max(30),
  confidence: z.string().trim().min(1).max(80),
  competence: z.string().trim().min(1).max(80),
  /** The maker's posture word: Model, Assist, Watch, Launch. */
  posture: z.string().trim().min(1).max(30),
  guidance: z.string().trim().min(1).max(800),
});
export type StageText = z.infer<typeof StageText>;

/** Seed text from the design and the video notes. */
export const DEFAULT_STAGES: StageText[] = [
  {
    name: 'D1',
    confidence: 'High confidence',
    competence: 'Low competence',
    posture: 'Model',
    guidance: "They don't know what they don't know. Do it in front of them and let them do it soon; practice is what reveals the gaps.",
  },
  {
    name: 'D2',
    confidence: 'Low confidence',
    competence: 'Low competence',
    posture: 'Assist',
    guidance:
      'The fork. Some quit here ("the pit of despair"). Give vision (re-cast why), time (make space to process frustrations, model it again) and grace (draw closer, don\'t back off).',
  },
  {
    name: 'D3',
    confidence: 'Growing confidence',
    competence: 'Growing competence',
    posture: 'Watch',
    guidance: 'Confidence and competence converge. Let them lead; you observe and debrief what worked and what to adapt.',
  },
  {
    name: 'D4',
    confidence: 'High confidence',
    competence: 'High competence',
    posture: 'Launch',
    guidance:
      'It is a lifestyle now. Send them to teach someone else, and remind them how hard it was at first so they can walk a new disciple through it.',
  },
];

export const SquareSettings = z.object({
  stages: z.array(StageText).length(4).default(DEFAULT_STAGES),
});
export type SquareSettings = z.infer<typeof SquareSettings>;

const id = z.string().uuid();
export const RefIn = z.object({ type: z.string().min(1), id: z.string().min(1) });

export const StartInput = z
  .object({
    discipleId: id,
    skillRef: RefIn.optional(),
    skillText: z.string().trim().min(1).max(160).optional(),
    /** Label of the skill Ref as the maker saw it, kept in case the Ref is later removed. */
    skillLabel: z.string().trim().max(200).optional(),
    stage: z.number().int().min(1).max(4).default(1),
  })
  .refine((v) => !!v.skillRef !== !!v.skillText, { message: 'Use a Leadership Pipeline skill or type your own, not both' });

export const MoveInput = z.object({
  id,
  direction: z.enum(['back', 'advance']),
  /** The stage the maker was looking at; a different current stage answers CONFLICT. */
  fromStage: z.number().int().min(1).max(4).optional(),
  note: z.string().trim().max(2000).optional(),
  /** Required to advance past D4. */
  launched: z.boolean().optional(),
});
export const TrackIdInput = z.object({ id });
export const NoteInput = z.object({ id, body: z.string().trim().min(1).max(4000) });
export const ListInput = z.object({ includeLaunched: z.boolean().default(false) });
export const PersonInput = z.object({ personId: id });
export const FocusInput = z.object({ focusId: id });
export const SearchInput = z.object({ q: z.string().trim().max(80) });
