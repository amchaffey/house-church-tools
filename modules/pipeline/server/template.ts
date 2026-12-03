import type { Db } from '@hct/kernel-sdk';
import { eq } from '@hct/kernel-sdk/db';
import { seedPosition } from '../shared/index.ts';
import { column, level, option, pipeline } from './schema.ts';

/** The seed from the design: Roles come from the Leadership Pipeline drawing, the rest are examples to edit. */
const LEVELS = ['Leading Self', 'Leading Others', 'Leading Leaders'];
const COLUMNS: { name: string; kind: 'role' | 'growth'; offersSquare: boolean }[] = [
  { name: 'Roles', kind: 'role', offersSquare: false },
  { name: 'Competencies', kind: 'growth', offersSquare: false },
  { name: 'Commitment / Character / Calling', kind: 'growth', offersSquare: false },
  { name: 'Content and Vehicle', kind: 'growth', offersSquare: true },
];
const OPTIONS: string[][][] = [
  // [level][column] -> labels
  [
    ['DG Member', 'HC Member'],
    ['Daily time with God', 'Sharing my story'],
    ['Faithfulness', 'Humility'],
    ['Three Circles', 'Prayer rhythm'],
  ],
  [
    ['HC Leaders', 'DG Leaders'],
    ['Leading a discussion', 'Coaching one to one'],
    ['Servant heart', 'Calling to shepherd'],
    ['Discovery Bible Study', 'Leading a D-Group'],
  ],
  [
    ['House Church Shepherds', 'HC Leaders', 'DG Leader'],
    ['Raising up leaders', 'Casting vision'],
    ['Perseverance', 'Calling to multiply'],
    ['Launching a house church', 'Mentoring shepherds'],
  ],
];

/** Make sure this house church has its one pipeline row (and the seed template). Safe to call concurrently. */
export async function ensureTemplate(tx: Db, communityId: string) {
  const find = () => tx.select().from(pipeline).where(eq(pipeline.communityId, communityId)).limit(1);
  const existing = await find();
  if (existing[0]) return existing[0];
  const [created] = await tx.insert(pipeline).values({ communityId, name: 'Leadership Pipeline' }).onConflictDoNothing().returning();
  if (!created) return (await find())[0]!;
  const levels = await tx
    .insert(level)
    .values(LEVELS.map((name, i) => ({ communityId, pipelineId: created.id, name, position: seedPosition(i) })))
    .returning();
  const columns = await tx
    .insert(column)
    .values(COLUMNS.map((c, i) => ({ communityId, pipelineId: created.id, ...c, position: seedPosition(i) })))
    .returning();
  const rows = levels.flatMap((l, li) =>
    columns.flatMap((c, ci) =>
      (OPTIONS[li]?.[ci] ?? []).map((label, i) => ({ communityId, levelId: l.id, columnId: c.id, label, position: seedPosition(i) })),
    ),
  );
  await tx.insert(option).values(rows);
  return created;
}
