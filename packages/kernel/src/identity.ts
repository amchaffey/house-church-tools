import { createHash, randomBytes } from 'node:crypto';
import { uuidv7 } from '@hct/contracts';
import type { Db } from '@hct/kernel-sdk';
import { and, authUser, eq, grant, invite, isNull, person, sql } from '@hct/kernel-sdk/db';
import { authAccount, authSession, authVerification } from '@hct/kernel-sdk/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Env } from './config.ts';
import { getOrCreateChurch } from './communities.ts';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(
  db: Db,
  env: Env,
  hooks: { sendReset: (personId: string | null, email: string, name: string, url: string) => Promise<void> },
) {
  const lookup = async (email: string) => {
    const [p] = await db.select().from(person).where(sql`lower(${person.email}) = ${email.toLowerCase()}`);
    return p;
  };
  return betterAuth({
    baseURL: env.APP_URL,
    secret: env.APP_SECRET,
    trustedOrigins: [env.APP_URL],
    database: drizzleAdapter(db as never, {
      provider: 'pg',
      schema: { user: authUser, session: authSession, account: authAccount, verification: authVerification },
    }),
    emailAndPassword: {
      enabled: true,
      // Accounts are created from invites (see acceptInvite) or Google; public sign-up is closed.
      disableSignUp: true,
      minPasswordLength: 8,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        const p = await lookup(user.email);
        await hooks.sendReset(p?.id ?? null, user.email, user.name, url);
      },
    },
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
        : {},
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    user: { additionalFields: { personId: { type: 'string', required: false, input: false } } },
    advanced: {
      database: { generateId: () => uuidv7() },
      useSecureCookies: env.APP_URL.startsWith('https'),
      // Behind Fly's proxy the real client address is in Fly-Client-IP (X-Forwarded-For can be spoofed); used for rate limits.
      ipAddress: { ipAddressHeaders: ['fly-client-ip'] },
    },
    databaseHooks: {
      user: {
        create: {
          // Only emails already in the directory may have an account.
          before: async (user) => {
            const p = await lookup(user.email);
            if (!p || p.archivedAt) throw new Error('This email is not in the directory');
            return { data: { ...user, email: user.email.toLowerCase(), personId: p.id } };
          },
          after: async (user) => {
            const pid = (user as { personId?: string }).personId;
            if (pid)
              await db
                .update(invite)
                .set({ usedAt: new Date() })
                .where(and(eq(invite.personId, pid), isNull(invite.usedAt)));
          },
        },
      },
    },
  });
}

/** Create the account (with a password) for a directory person. Used by invite accept and the seed script. */
export async function createPasswordAccount(auth: Auth, personId: string, db: Db, password: string) {
  const [p] = await db.select().from(person).where(eq(person.id, personId));
  if (!p?.email) throw new Error('Person has no email');
  const ctx = await auth.$context;
  const [existing] = await db.select().from(authUser).where(sql`lower(${authUser.email}) = ${p.email.toLowerCase()}`);
  if (existing) throw new Error('This account is already set up. Sign in instead.');
  const id = uuidv7();
  const [user] = await db
    .insert(authUser)
    .values({ id, name: `${p.firstName} ${p.lastName}`, email: p.email.toLowerCase(), emailVerified: true, personId })
    .returning();
  await db
    .insert(authAccount)
    .values({ id: uuidv7(), userId: id, accountId: id, providerId: 'credential', password: await ctx.password.hash(password) });
  await db
    .update(invite)
    .set({ usedAt: new Date() })
    .where(and(eq(invite.personId, personId), isNull(invite.usedAt)));
  return user!;
}

export async function createInviteToken(db: Db, personId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.insert(invite).values({ personId, tokenHash: sha256(token) });
  return token;
}

/** The invite's person if the link is still unused. Opening it never changes anything. */
export async function peekInvite(db: Db, token: string) {
  const [i] = await db
    .select()
    .from(invite)
    .where(eq(invite.tokenHash, sha256(token)));
  if (!i || i.usedAt) return null;
  const [p] = await db.select().from(person).where(eq(person.id, i.personId));
  return p ? { personId: p.id, name: `${p.firstName} ${p.lastName}`, email: p.email } : null;
}

/** First run: CHURCH_ADMIN_EMAIL becomes church admin (no house church yet) and gets an invite. Returns the invite token if one was created. */
export async function ensureFirstRun(db: Db, env: Env): Promise<{ personId: string; token: string } | null> {
  const email = env.CHURCH_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return null;
  const [existing] = await db.select().from(person).where(sql`lower(${person.email}) = ${email}`);
  if (existing) return null;
  await getOrCreateChurch(db);
  const [p] = await db.insert(person).values({ firstName: 'Church', lastName: 'Admin', email, communityId: null }).returning();
  await db.insert(grant).values({ communityId: null, personId: p!.id, permission: 'church.admin' });
  return { personId: p!.id, token: await createInviteToken(db, p!.id) };
}

/** First run, developer: DEVELOPER_EMAIL gets a directory person (no house church, no grants) so the reserved address always belongs to a seeded person. */
export async function ensureDeveloperPerson(db: Db, env: Env): Promise<{ personId: string; token: string } | null> {
  const email = env.DEVELOPER_EMAIL?.trim().toLowerCase();
  if (!email) return null;
  const [existing] = await db.select().from(person).where(sql`lower(${person.email}) = ${email}`);
  if (existing) return null;
  await getOrCreateChurch(db);
  const [p] = await db.insert(person).values({ firstName: 'Developer', lastName: '', email, communityId: null }).returning();
  return { personId: p!.id, token: await createInviteToken(db, p!.id) };
}
