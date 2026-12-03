/** Tool hue keys from the design system. Each gives --hue-<key> and --hue-<key>-tint. */
export const HUES = [
  'slate',
  'teal',
  'indigo',
  'plum',
  'gold',
  'brick',
  'olive',
  'violet',
  'rose',
  'tomato',
  'blue',
  'stone',
  'pine',
  'cyan',
] as const;
export type Hue = (typeof HUES)[number];
