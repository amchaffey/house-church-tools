import { z } from 'zod';

export const HelloSettings = z.object({ greeting: z.string().default('Hello') });
export type HelloSettings = z.infer<typeof HelloSettings>;
export const AddGreeting = z.object({ text: z.string().min(1).max(200) });
