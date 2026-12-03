import { moduleDb } from '@hct/kernel-sdk/db';
import { text } from 'drizzle-orm/pg-core';

const { schema, table, id, communityId, personId, createdAt } = moduleDb('hello');

// drizzle-kit needs the schema object exported, or it tries to drop the schema on the next push
export { schema };

export const greeting = table('greeting', {
  id: id(),
  communityId: communityId(),
  personId: personId(),
  text: text('text').notNull(),
  createdAt: createdAt(),
});
