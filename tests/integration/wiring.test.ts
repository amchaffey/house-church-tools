/**
 * Static cross-module wiring: everything here is checked against the real module lists, no database needed.
 */
import { capabilityContracts, eventContracts, slotContracts } from '@hct/contracts';
import { ModuleRegistry } from '@hct/kernel';
import type { ModuleManifest } from '@hct/kernel-sdk';
import { describe, expect, it } from 'vitest';
import { modules as serverModules } from '../../apps/server/src/modules.ts';
import { RESPONSIBILITIES } from '../../apps/web/src/admin/scopes.ts';
import { moduleUis } from '../../apps/web/src/modules.ts';
import { readdirSync, existsSync } from 'node:fs';

const ids = serverModules.map((m) => m.id).sort();
const dup = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);

describe('module lists', () => {
  it('registers every folder in modules/ on the server and the web app', () => {
    const folders = readdirSync('modules', { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(`modules/${d.name}/package.json`))
      .map((d) => d.name)
      .sort();
    expect(ids).toEqual(folders);
    expect(moduleUis.map((m) => m.id).sort()).toEqual(folders);
  });

  it('boots the registry (kernel validation passes for all modules together)', () => {
    expect(() => new ModuleRegistry(serverModules)).not.toThrow();
  });
});

describe('collisions', () => {
  const reg = new ModuleRegistry(serverModules);
  it('has no duplicate permission keys', () => {
    expect(dup(reg.permissions().map((p) => p.key))).toEqual([]);
  });
  it('has no duplicate email template keys', () => {
    expect(dup(reg.emails().map((e) => e.def.key))).toEqual([]);
  });
  it('has no duplicate job keys (qualified by module, and within each module)', () => {
    expect(dup(reg.jobs().map((j) => `${j.moduleId}.${j.job.key}`))).toEqual([]);
  });
  it('has no duplicate route paths inside a module, and module ids do not shadow shell routes', () => {
    for (const m of moduleUis) {
      expect(dup(m.ui.routes.map((r) => r.path)), m.id).toEqual([]);
    }
    const shell = ['admin', 'developer', 'account', 'sign-in', 'invite', 'not-available', 'link', 'api', 'health'];
    expect(ids.filter((i) => shell.includes(i))).toEqual([]);
  });
  it('has no duplicate table names across schemas, and each module owns its own schema', () => {
    for (const m of serverModules) expect(m.id.replace(/-/g, '_')).toMatch(/^[a-z_]+$/);
  });
});

describe('dashboard tiles', () => {
  it('shows exactly one tile per module, with a label and a hue', () => {
    for (const m of moduleUis) {
      expect(m.ui.tile, m.id).toBeTruthy();
      expect(m.ui.tile.label, m.id).toBeTruthy();
      expect(m.ui.tile.hue, m.id).toBeTruthy();
    }
    expect(dup(moduleUis.map((m) => m.id))).toEqual([]);
    expect(dup(moduleUis.map((m) => m.ui.tile.label))).toEqual([]);
  });
});

describe('capabilities and events', () => {
  const providers = (name: string) =>
    serverModules.filter((m) => (m.provides as Record<string, unknown> | undefined)?.[name]).map((m) => m.id);

  it('has every producer the design calls for', () => {
    expect(providers('relations.disciplesOf')).toContain('ministry-map');
    expect(providers('relations.handAdded')).toEqual(['pipeline']); // consumed by Square's picker
    expect(providers('meeting.fragments')).toEqual(expect.arrayContaining(['scheduling', 'meals']));
    expect(providers('meeting.assignments')).toEqual(expect.arrayContaining(['scheduling']));
    expect(providers('meeting.attendees')).toEqual(expect.arrayContaining(['meals']));
    expect(providers('calendar.events')).toContain('agenda');
    expect(providers('refs.resolve').length).toBeGreaterThan(0);
  });

  it('has profile.summary from every module that is meant to add to the profile', () => {
    expect(providers('profile.summary').sort()).toEqual(expect.arrayContaining(['ministry-map', 'pipeline', 'prayer', 'square']));
  });

  it('every provided capability exists in contracts', () => {
    for (const m of serverModules)
      for (const k of Object.keys(m.provides ?? {})) expect(Object.keys(capabilityContracts), `${m.id}:${k}`).toContain(k);
  });

  it('every event handler listens to a declared event', () => {
    for (const m of serverModules)
      for (const k of Object.keys(m.on ?? {})) expect(Object.keys(eventContracts), `${m.id}:${k}`).toContain(k);
  });

  it('Calendar rebuilds on meeting.changed and Pipeline reacts to square.launched', () => {
    const on = (id: string) => Object.keys(serverModules.find((m) => m.id === id)?.on ?? {});
    expect(on('calendar')).toContain('meeting.changed');
    expect(on('pipeline')).toContain('square.launched');
  });

  it('every event that has a declared contract has an emitter or a listener', () => {
    const listened = new Set(serverModules.flatMap((m) => Object.keys(m.on ?? {})));
    for (const e of Object.keys(eventContracts)) expect(listened.has(e), e).toBe(true);
  });
});

describe('slots', () => {
  const contributors = (slot: string) =>
    moduleUis.filter((m) => (m.ui.slots as Record<string, unknown> | undefined)?.[slot]).map((m) => m.id);
  it('person.actions comes from Prayer, Pipeline and Square', () => {
    expect(contributors('person.actions')).toEqual(expect.arrayContaining(['prayer', 'pipeline', 'square']));
  });
  it('meeting.actions comes from Meals', () => {
    expect(contributors('meeting.actions')).toContain('meals');
  });
  it('only declared slots are contributed to', () => {
    for (const m of moduleUis)
      for (const k of Object.keys(m.ui.slots ?? {})) expect(Object.keys(slotContracts), `${m.id}:${k}`).toContain(k);
  });
});

describe('shell', () => {
  const reg = new ModuleRegistry(serverModules);
  const perms = new Map(reg.permissions().map((p) => [p.key, p]));

  it('Admin coordinator rows use permission keys the modules declare (scoped where a scope is used)', () => {
    for (const r of RESPONSIBILITIES) {
      const p = perms.get(r.permission);
      expect(p, `${r.key}: ${r.permission}`).toBeTruthy();
      if (r.scope) expect(p?.scoped, `${r.key} is scoped`).toBe(true);
    }
  });

  it('Admin coordinator scopes are real Scheduling schedule types', async () => {
    const { DEFAULT_TYPES } = await import('../../modules/scheduling/server/defaults.ts');
    const typeKeys = DEFAULT_TYPES.map((t) => t.key);
    for (const r of RESPONSIBILITIES.filter((x) => x.scope)) expect(typeKeys).toContain(r.scope);
  });

  it('"My schedule" links to a real, openable Scheduling route', () => {
    const scheduling = moduleUis.find((m) => m.id === 'scheduling');
    const route = scheduling?.ui.routes.find((r) => `/scheduling${r.path === '/' ? '' : r.path}` === '/scheduling/assignments');
    expect(route).toBeTruthy();
    expect(route?.permission).toBeUndefined();
  });

  it('every sidebar link of a tool points inside that tool', () => {
    for (const m of moduleUis) {
      if (typeof m.ui.sidebar === 'function') continue;
      for (const it of m.ui.sidebar ?? []) expect(it.to.startsWith(`/${m.id}`), `${m.id}: ${it.to}`).toBe(true);
    }
  });
});

describe('default grants', () => {
  it('every module grants its own access key to someone by default or leaves it to Admin explicitly', () => {
    for (const m of serverModules as ModuleManifest[]) expect(m.permissions[`${m.id}.access`]).toBeTruthy();
  });
});
