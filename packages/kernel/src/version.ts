import pkg from '../../../package.json' with { type: 'json' };

/** The app version shown in problem reports and /health: package.json version and the short git commit of the build ("dev" when unknown). */
export const appVersion = (env: { GIT_SHA?: string | undefined }) => ({
  version: pkg.version,
  sha: env.GIT_SHA?.trim().slice(0, 12) || 'dev',
});
export const appVersionLabel = (env: { GIT_SHA?: string | undefined }) => {
  const v = appVersion(env);
  return `${v.version} · ${v.sha}`;
};
