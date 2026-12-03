import { api } from '@hct/kernel-sdk';
import { and, desc, eq } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { AddGreeting, type HelloSettings } from '../shared/index.ts';
import { greeting } from './schema.ts';

export const router = {
  list: api.can('hello.access').handler(async ({ context }) => {
    const rows = await context.tx((tx) =>
      tx.select().from(greeting).where(eq(greeting.communityId, context.communityId)).orderBy(desc(greeting.createdAt)).limit(50),
    );
    const s = await context.settings.get<HelloSettings>();
    return { greeting: s.greeting, rows };
  }),
  add: api
    .can('hello.access')
    .input(AddGreeting)
    .handler(async ({ context, input }) => {
      const [row] = await context.tx((tx) =>
        tx.insert(greeting).values({ communityId: context.communityId, personId: context.user.personId, text: input.text }).returning(),
      );
      return row!;
    }),
  remove: api
    .can('hello.manage')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      await context.tx((tx) => tx.delete(greeting).where(and(eq(greeting.id, input.id), eq(greeting.communityId, context.communityId))));
    }),
};
