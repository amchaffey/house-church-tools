/** Dev seed: one church, one house church, groups, default grants and a developer/admin you can log in as. Idempotent. */
import { Kernel, createCommunity, createPasswordAccount, getOrCreateChurch, loadEnv } from '@hct/kernel';
import { and, authUser, community, communityModule, eq, grant, group, groupMember, person, sql } from '@hct/kernel-sdk/db';
import { modules } from './modules.ts';

export const DEV_EMAIL = 'dev@example.com';
export const DEV_PASSWORD = 'devpassword123';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Refusing to seed in production');
const kernel = new Kernel({ env: { ...env, DEVELOPER_EMAIL: env.DEVELOPER_EMAIL ?? DEV_EMAIL }, modules });
const db = kernel.db;

const church = await getOrCreateChurch(db, 'Dev Church');
let [c] = await db.select().from(community).limit(1);
if (!c) {
  const r = await createCommunity(db, kernel.registry, { name: 'Dev House Church', modules: kernel.registry.ids() });
  [c] = await db.select().from(community).where(eq(community.id, r.communityId));
}
const communityId = c!.id;
// Dev convenience: switch on every registered module (re-run after adding a module).
for (const id of kernel.registry.ids()) {
  await db.insert(communityModule).values({ communityId, moduleKey: id, enabled: true }).onConflictDoNothing();
}
const [admins] = await db
  .select()
  .from(group)
  .where(and(eq(group.communityId, communityId), eq(group.kind, 'admins')));

let [dev] = await db.select().from(person).where(sql`lower(${person.email}) = ${DEV_EMAIL}`);
if (!dev) [dev] = await db.insert(person).values({ communityId, firstName: 'Dev', lastName: 'Developer', email: DEV_EMAIL }).returning();
await db.insert(groupMember).values({ groupId: admins!.id, personId: dev!.id }).onConflictDoNothing();
const [hasChurchAdmin] = await db
  .select()
  .from(grant)
  .where(and(eq(grant.personId, dev!.id), eq(grant.permission, 'church.admin')));
if (!hasChurchAdmin) await db.insert(grant).values({ communityId: null, personId: dev!.id, permission: 'church.admin' });
const [u] = await db.select().from(authUser).where(eq(authUser.personId, dev!.id));
if (!u) await createPasswordAccount(kernel.auth, dev!.id, db, DEV_PASSWORD);

await kernel.sweep(); // creates upcoming meetings
console.log(
  `Seeded church "${church.name}", house church "${c!.name}". Sign in: ${DEV_EMAIL} / ${DEV_PASSWORD} (DEVELOPER_EMAIL must be ${DEV_EMAIL}; the default in .env.example)`,
);
await kernel.stop();
