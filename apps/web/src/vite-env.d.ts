/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare module 'virtual:help-index' {
  import type { HelpIndexEntry } from '../help-build/build.ts';
  const index: HelpIndexEntry[];
  export default index;
}
