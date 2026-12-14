export const fmtDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.');

/** On phones and tablets every button, field and dropdown inside is at least 44px tall (switches keep their shape). */
export const TOUCH =
  '[&_button:not([role=switch])]:max-lg:min-h-11 [&_input]:max-lg:h-11 [&_button:not([role=switch]):not([role=radio])]:max-lg:min-w-11';
