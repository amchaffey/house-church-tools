/**
 * The static module list (web). To add your module: uncomment YOUR two lines (the import and the array entry).
 * Each line is separate so parallel branches do not conflict. Do not touch other modules' lines.
 * The id must equal the module's server manifest id.
 */
import type { RegisteredModuleUi } from '@hct/kernel-sdk/client';

// import agenda from '@hct/module-agenda/ui';
// import calendar from '@hct/module-calendar/ui';
// import meals from '@hct/module-meals/ui';
// import ministryMap from '@hct/module-ministry-map/ui';
// import people from '@hct/module-people/ui';
import hello from '@hct/module-hello/ui';
// import pipeline from '@hct/module-pipeline/ui';
// import prayer from '@hct/module-prayer/ui';
// import scheduling from '@hct/module-scheduling/ui';
// import songbook from '@hct/module-songbook/ui';
// import square from '@hct/module-square/ui';

export const moduleUis: RegisteredModuleUi[] = [
  // { id: 'agenda', ui: agenda },
  // { id: 'calendar', ui: calendar },
  // { id: 'meals', ui: meals },
  // { id: 'ministry-map', ui: ministryMap },
  // { id: 'people', ui: people },
  { id: 'hello', ui: hello },
  // { id: 'pipeline', ui: pipeline },
  // { id: 'prayer', ui: prayer },
  // { id: 'scheduling', ui: scheduling },
  // { id: 'songbook', ui: songbook },
  // { id: 'square', ui: square },
];
