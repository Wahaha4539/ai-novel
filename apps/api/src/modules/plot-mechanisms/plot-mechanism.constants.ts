export const PLOT_MECHANISM_PATTERN_TYPES = [
  'plot_funny',
  'plot_meme',
  'plot_horror',
  'plot_mystery',
  'plot_burning',
  'plot_satisfying',
  'plot_romance',
  'plot_angst',
  'plot_power',
  'plot_adventure',
] as const;

export type PlotMechanismPatternType = (typeof PLOT_MECHANISM_PATTERN_TYPES)[number];

export const PLOT_MECHANISM_PATTERN_TYPE_SET = new Set<string>(PLOT_MECHANISM_PATTERN_TYPES);
