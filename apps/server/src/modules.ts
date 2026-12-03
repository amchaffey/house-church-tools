/**
 * The static module list (server). To add your module: uncomment YOUR two lines (the import and the array entry).
 * Each line is separate so parallel branches do not conflict. Do not reorder or touch other modules' lines.
 */
import type { ModuleManifest } from '@hct/kernel-sdk';

// import agenda from '@hct/module-agenda/server';
// import calendar from '@hct/module-calendar/server';
// import meals from '@hct/module-meals/server';
// import ministryMap from '@hct/module-ministry-map/server';
// import people from '@hct/module-people/server';
import hello from '@hct/module-hello/server';
// import pipeline from '@hct/module-pipeline/server';
// import prayer from '@hct/module-prayer/server';
// import scheduling from '@hct/module-scheduling/server';
// import songbook from '@hct/module-songbook/server';
// import square from '@hct/module-square/server';

export const modules: ModuleManifest[] = [
  // agenda,
  // calendar,
  // meals,
  // ministryMap,
  // people,
  hello,
  // pipeline,
  // prayer,
  // scheduling,
  // songbook,
  // square,
];
