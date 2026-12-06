import { readFileSync } from 'node:fs';
import { sep } from 'node:path';
import type { Plugin } from 'vite';
import { buildArticle, scanHelp } from './build.ts';

const INDEX_ID = 'virtual:help-index';
const RESOLVED = `\0${INDEX_ID}`;
const ARTICLE = /[\\/](?:modules[\\/]([^\\/]+)[\\/]ui|apps[\\/]web[\\/]src)[\\/]help[\\/][^\\/]+\.md$/;

/**
 * Help articles. Each `help/*.md` becomes a module whose default export is `{ html }` (so `import.meta.glob('./help/*.md', { import: 'default' })`
 * gives one lazy chunk per article), and `virtual:help-index` is the small search/route index (no bodies).
 * Any front matter, `help:` link or image problem fails the build.
 */
export function helpPlugin(): Plugin {
  return {
    name: 'hct-help',
    enforce: 'pre',
    resolveId(id) {
      return id === INDEX_ID ? RESOLVED : null;
    },
    load(id) {
      if (id === RESOLVED) {
        const { articles, errors } = scanHelp();
        if (errors.length) this.error(`Help articles have problems:\n${errors.map((e) => `  - ${e}`).join('\n')}`);
        for (const a of articles) this.addWatchFile(a.file);
        return `export default ${JSON.stringify(articles.map((a) => a.entry))};`;
      }
      const m = ARTICLE.exec(id);
      if (!m) return null;
      const module = m[1] ?? 'shell';
      const a = buildArticle(id, module, readFileSync(id, 'utf8'));
      const imports = a.imageTokens.map((t, i) => `import img${i} from ${JSON.stringify(t.file)};`).join('\n');
      const html = a.imageTokens.reduce((acc, t, i) => `${acc}.replace(${JSON.stringify(t.token)}, img${i})`, JSON.stringify(a.html));
      return `${imports}\nexport default { html: ${html} };`;
    },
    handleHotUpdate({ file, server }) {
      if (!file.endsWith('.md') || !file.includes(`${sep}help${sep}`)) return;
      const mod = server.moduleGraph.getModuleById(RESOLVED);
      if (mod) server.moduleGraph.invalidateModule(mod);
      server.ws.send({ type: 'full-reload' });
      return [];
    },
  };
}
