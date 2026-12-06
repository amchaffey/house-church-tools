import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { type ReportContext, buildIssue, describeBrowser, firstNameLastInitial, issueTitle, neutralize } from '../src/feedback.ts';
import { createGithubClient, pemToPkcs8, signAppJwt } from '../src/github.ts';

const ctx: ReportContext = {
  path: '/songbook/sets/abc',
  route: '/songbook/sets/$setId',
  moduleId: 'songbook',
  viewport: { w: 390, h: 844 },
  theme: 'dark',
  reducedMotion: false,
  pwa: false,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  errors: [{ message: 'Boom @everyone #12', procedure: 'songbook.sets.transpose', status: 500 }],
  from: 'Jordan P.',
  role: 'member',
  church: 'Joy of Being',
  timezone: 'America/New_York',
  tool: { id: 'songbook', name: 'Songbook', mode: 'live' },
};
const report = (over: Partial<Parameters<typeof buildIssue>[0]> = {}) => ({
  id: 42,
  kind: 'bug' as const,
  body: "Chords don't change.\nPlease @octocat see #1 and fix | now",
  createdAt: new Date('2026-12-06T01:14:00Z'),
  screenshotKey: 'AAAAAAAAAAAAAAAAAAAAAA',
  context: ctx,
  ...over,
});

describe('issue body', () => {
  const issue = buildIssue(report(), { appUrl: 'https://hct.example/', version: '0.1.0 · f96f8ea' });

  it('quotes every line and neutralizes mentions and issue references', () => {
    expect(issue.body).toContain("> Chords don't change.");
    expect(issue.body).toContain('> Please @​octocat see #​1 and fix \\| now');
    expect(issue.body).not.toMatch(/@octocat|#1(?!2)/);
    expect(neutralize('@a #b')).toBe('@​a #​b');
  });
  it('keeps report text inside the quote as plain text', () => {
    const body = (text: string) =>
      buildIssue(report({ body: text, screenshotKey: null }), { appUrl: 'https://x', version: 'dev' }).body.split('\n\n| | |')[0]!;
    // a bare carriage return is a line break too, and every line stays quoted
    expect(body('first line here\rsecond\r\nthird')).toBe('> first line here\n> second\n> third');
    // raw HTML and images are shown, not rendered
    expect(body('<a href="http://evil">x</a> & more')).toBe('> &lt;a href="http://evil"&gt;x&lt;/a&gt; &amp; more');
    expect(body('![x](http://evil/p.png) [l](u) `c` *b* _i_ ~s~')).toBe(
      '> \\!\\[x\\]\\(http://evil/p.png\\) \\[l\\]\\(u\\) \\`c\\` \\*b\\* \\_i\\_ \\~s\\~',
    );
    // leading heading and list markers
    expect(body('# Big\n- item\n1. one')).toBe('> \\#​ Big\n> \\- item\n> 1\\. one');
    // a pasted issue or pull request URL does not cross-reference
    const linked = body('see https://github.com/o/r/issues/12 and github.com/o/r/pull/3');
    expect(linked).not.toMatch(/issues\/12|pull\/3/);
    expect(linked).toContain('issues/​12');
    expect(linked).toContain('pull/​3');
  });
  it('puts a hidden marker in the body and escapes the pipe in the page cell', () => {
    expect(issue.body).toContain('<!-- hct-report-42 -->');
    const piped = buildIssue(report({ context: { ...ctx, route: '/a|b' } }), { appUrl: 'https://x', version: 'dev' });
    expect(piped.body).toContain('`/a\\|b`');
  });
  it('shows name, role, house church, report number, page, version, browser and church time', () => {
    expect(issue.body).toContain('| From | Jordan P. (member, Joy of Being) · report 42 in the app |');
    expect(issue.body).toContain('`/songbook/sets/$setId` (Songbook, Live)');
    expect(issue.body).toContain('| Version | 0.1.0 · f96f8ea |');
    expect(issue.body).toContain('Safari 18 on iPhone · 390×844 · dark');
    expect(issue.body).toMatch(/Sat Dec 5, 8:14 PM EST/);
  });
  it('embeds the screenshot from the app and lists recent errors without breaking out', () => {
    expect(issue.body).toContain('![screenshot](https://hct.example/f/AAAAAAAAAAAAAAAAAAAAAA.jpg)');
    expect(issue.body).toContain('<details><summary>Recent errors (1)</summary>');
    expect(issue.body).toContain('songbook.sets.transpose · 500 · Boom @​everyone #​12');
  });
  it('omits the picture when there is none and never contains an email', () => {
    const plain = buildIssue(report({ screenshotKey: null, context: { ...ctx, errors: [] } }), { appUrl: 'https://x', version: 'dev' });
    expect(plain.body).not.toContain('![screenshot]');
    expect(plain.body).not.toContain('<details>');
    expect(JSON.stringify(issue)).not.toMatch(/\S+@\S+\.\S+/);
  });
  it('labels with feedback, the kind and the tool (or shell)', () => {
    expect(issue.labels).toEqual(['feedback', 'bug', 'tool:songbook']);
    const shell = buildIssue(report({ kind: 'idea', context: { ...ctx, tool: { id: null, name: 'App', mode: null } } }), {
      appUrl: 'https://x',
      version: 'dev',
    });
    expect(shell.labels).toEqual(['feedback', 'idea', 'tool:shell']);
  });
  it('titles with the tool name and the first line, cut to 80 characters', () => {
    expect(issue.title).toBe("[Songbook] Chords don't change.");
    const long = issueTitle('Songbook', `${'word '.repeat(40)}\nsecond`);
    expect(long.length).toBeLessThanOrEqual('[Songbook] '.length + 80);
    expect(long.endsWith('…')).toBe(true);
    expect(issueTitle('Songbook', '\n\n  @bob hi')).toBe('[Songbook] @​bob hi');
  });
  it('helpers', () => {
    expect(firstNameLastInitial({ firstName: 'Jordan', lastName: 'Park' })).toBe('Jordan P.');
    expect(firstNameLastInitial({ firstName: 'Cher', lastName: '' })).toBe('Cher');
    expect(describeBrowser('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.1')).toBe('Edge 130 on Windows');
  });
});

describe('GitHub App JWT', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const pkcs1 = privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;

  for (const [name, pem] of [
    ['PKCS#8', pkcs8],
    ['PKCS#1 (RSA PRIVATE KEY)', pkcs1],
    ['PKCS#1 with literal \\n', pkcs1.replace(/\n/g, '\\n')],
  ] as const) {
    it(`signs a verifiable RS256 token from a ${name} key`, async () => {
      const at = Date.UTC(2026, 11, 6, 12, 0, 0);
      const jwt = await signAppJwt('12345', pem, at);
      const [h, p, s] = jwt.split('.') as [string, string, string];
      expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
      expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({ iat: at / 1000 - 60, exp: at / 1000 + 540, iss: '12345' });
      const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'));
      expect(ok).toBe(true);
    });
  }
  it('wraps PKCS#1 into a PKCS#8 that Node accepts', () => {
    expect(pemToPkcs8(pkcs1).length).toBeGreaterThan(pemToPkcs8(pkcs8).length - 40);
    expect(() => pemToPkcs8('not a key')).toThrow(/PEM/);
  });

  it('caches the installation token until 5 minutes before it expires', async () => {
    let t = Date.UTC(2026, 11, 6, 12, 0, 0);
    const calls: string[] = [];
    const fetchFake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method} ${String(url)}`);
      if (String(url).includes('access_tokens'))
        return Response.json({ token: 'tok', expires_at: new Date(t + 3600_000).toISOString() }, { status: 201 });
      if (String(url).endsWith('/issues')) return Response.json({ number: 7 }, { status: 201 });
      return Response.json({}, { status: 201 });
    }) as unknown as typeof fetch;
    const gh = createGithubClient(
      { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: pkcs1, GITHUB_APP_INSTALLATION_ID: '99', GITHUB_REPO: 'o/r' },
      { fetch: fetchFake, now: () => t },
    );
    expect(gh.configured).toBe(true);
    await gh.createIssue({ title: 't', body: 'b', labels: [] });
    await gh.createIssue({ title: 't', body: 'b', labels: [] });
    expect(calls.filter((c) => c.includes('access_tokens'))).toEqual(['POST https://api.github.com/app/installations/99/access_tokens']);
    t += 56 * 60_000;
    await gh.createIssue({ title: 't', body: 'b', labels: [] });
    expect(calls.filter((c) => c.includes('access_tokens'))).toHaveLength(2);
  });

  it('is not configured unless all four settings exist, and creates each label once (422 is fine)', async () => {
    expect(createGithubClient({ GITHUB_APP_ID: '1' }).configured).toBe(false);
    const fetchFake = vi.fn(async (url: string | URL | Request) =>
      String(url).includes('access_tokens')
        ? Response.json({ token: 'tok', expires_at: new Date(Date.now() + 3600_000).toISOString() })
        : new Response('{}', { status: 422 }),
    ) as unknown as typeof fetch;
    const gh = createGithubClient(
      { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: pkcs8, GITHUB_APP_INSTALLATION_ID: '9', GITHUB_REPO: 'o/r' },
      { fetch: fetchFake },
    );
    expect(await gh.ensureLabels([{ name: 'feedback', color: 'aaaaaa' }])).toEqual(['feedback']);
    await gh.ensureLabels([{ name: 'feedback', color: 'aaaaaa' }]);
    expect((fetchFake as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([u]) => String(u).endsWith('/labels'))).toHaveLength(1);
  });

  it('only reports labels that exist, so a failed one is tried again', async () => {
    const fetchFake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes('access_tokens'))
        return Response.json({ token: 't', expires_at: new Date(Date.now() + 3600_000).toISOString() });
      return new Response('{}', { status: JSON.parse(String(init?.body)).name === 'bad' ? 500 : 201 });
    }) as unknown as typeof fetch;
    const gh = createGithubClient(
      { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: pkcs8, GITHUB_APP_INSTALLATION_ID: '9', GITHUB_REPO: 'o/r' },
      { fetch: fetchFake },
    );
    expect(
      await gh.ensureLabels([
        { name: 'bad', color: 'aaaaaa' },
        { name: 'good', color: 'aaaaaa' },
      ]),
    ).toEqual(['good']);
  });
});
