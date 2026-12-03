# modules/

One folder per tool, added by the module's author: `people`, `songbook`, `prayer`, `ministry-map`, `pipeline`,
`square`, `scheduling`, `meals`, `calendar`, `agenda`.

Read `docs/MODULE_GUIDE.md` first. A working reference module lives in `docs/example-module/hello` (copy it).
Modules import only `@hct/kernel-sdk`, `@hct/contracts`, `@hct/ui` and npm packages. Never another module.
