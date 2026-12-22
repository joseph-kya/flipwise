export type AccentId = 'blue' | 'indigo' | 'purple' | 'pink' | 'orange' | 'teal';
export type ThemeMode = 'auto' | 'light' | 'dark' | 'black';
export type CardStyle = 'classic' | 'glass' | 'paper';
export type FontFamily = 'system' | 'rounded' | 'serif';
export type TextSize = 'sm' | 'md' | 'lg';
export type MotionSetting = 'full' | 'reduced' | 'off';
export type EffectiveMotion = 'full' | 'reduced' | 'off';
export type GradientMotion = 'animated' | 'still';
export type GradientPalette =
  | 'ocean'
  | 'dusk'
  | 'ember'
  | 'moss'
  | 'twilight'
  | 'glacier'
  | 'rose'
  | 'gold'
  | 'ink';
export type GradientIntensity = 'subtle' | 'bold';

export type PacePreset = 'slow' | 'medium' | 'aggressive' | 'exam' | 'custom';

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type EasyDayLevel = 'normal' | 'reduced' | 'minimum';
export type EasyDays = Record<Weekday, EasyDayLevel>;

export const WEEKDAYS: ReadonlyArray<{ id: Weekday; short: string; label: string }> = [
  { id: 'mon', short: 'Mon', label: 'Monday' },
  { id: 'tue', short: 'Tue', label: 'Tuesday' },
  { id: 'wed', short: 'Wed', label: 'Wednesday' },
  { id: 'thu', short: 'Thu', label: 'Thursday' },
  { id: 'fri', short: 'Fri', label: 'Friday' },
  { id: 'sat', short: 'Sat', label: 'Saturday' },
  { id: 'sun', short: 'Sun', label: 'Sunday' },
];

/** Anki 24.11 Easy Days target load multipliers per level. */
export const EASY_DAY_WEIGHT: Record<EasyDayLevel, number> = {
  normal: 1,
  reduced: 0.5,
  minimum: 0,
};

export const DEFAULT_EASY_DAYS: EasyDays = {
  mon: 'normal',
  tue: 'normal',
  wed: 'normal',
  thu: 'normal',
  fri: 'normal',
  sat: 'normal',
  sun: 'normal',
};

const VALID_EASY_DAY_LEVELS = new Set<string>(['normal', 'reduced', 'minimum']);

export function sanitizeEasyDays(input: unknown): EasyDays {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const pick = (day: Weekday): EasyDayLevel =>
    typeof raw[day] === 'string' && VALID_EASY_DAY_LEVELS.has(raw[day])
      ? (raw[day] as EasyDayLevel)
      : 'normal';
  return {
    mon: pick('mon'),
    tue: pick('tue'),
    wed: pick('wed'),
    thu: pick('thu'),
    fri: pick('fri'),
    sat: pick('sat'),
    sun: pick('sun'),
  };
}

/** True when Easy Days expresses a relative preference between weekdays (not all 7 identical). */
export function hasEasyDays(easyDays: EasyDays | undefined): boolean {
  if (!easyDays) return false;
  const first = easyDays.mon;
  for (const { id } of WEEKDAYS) {
    if (easyDays[id] !== first) return true;
  }
  return false;
}

/** True when at least one weekday is set to Reduced or Minimum (even if all 7 match). */
export function anyEasyDayConfigured(easyDays: EasyDays | undefined): boolean {
  if (!easyDays) return false;
  for (const { id } of WEEKDAYS) {
    if (easyDays[id] !== 'normal') return true;
  }
  return false;
}

export interface AppearanceSettings {
  retention: number;
  /** Spread future review due dates evenly within each card's fuzz window (Anki 23.10+/24.11). */
  loadBalance: boolean;
  /** Per-weekday target review load (Normal / Reduced / Minimum, Anki 24.11 Easy Days). */
  easyDays: EasyDays;
  /** New cards per day across all courses (was STUDY_CONFIG.globalNew). */
  newPerDay: number;
  /** Reviews per day across all courses; null = no limit. */
  reviewsPerDay: number | null;
  /** Last preset applied to every course. */
  pace: PacePreset;
  accent: AccentId;
  theme: ThemeMode;
  cardStyle: CardStyle;
  font: FontFamily;
  textSize: TextSize;
  motion: MotionSetting;
  /** Gradient on the Today and Notes heroes, sheet headers and the session-complete sheet. */
  gradientSurfaces: boolean;
  /** A faint gradient behind the whole app. */
  gradientBackground: boolean;
  /** Animated or still. Reduce Motion (system, or Motion set below Full) forces still. */
  gradientMotion: GradientMotion;
  gradientPalette: GradientPalette;
  gradientIntensity: GradientIntensity;
  /**
   * Reduced gradient: Home and the full-screen practice backdrops use the calmer, darker even
   * field (Ambient variant="full", even 0.75 scrim). Off (default): the vivid onboarding field.
   * Cards and heroes are the same either way.
   */
  gradientReduced: boolean;
}

export const SETTINGS_STORAGE_KEY = 'flipwise.appearance.v1';

export const DEFAULT_SETTINGS: AppearanceSettings = {
  retention: .9,
  loadBalance: false,
  easyDays: DEFAULT_EASY_DAYS,
  newPerDay: 40,
  reviewsPerDay: null,
  pace: 'custom',
  accent: 'blue',
  theme: 'auto',
  cardStyle: 'classic',
  font: 'system',
  textSize: 'md',
  motion: 'full',
  gradientSurfaces: true,
  gradientBackground: false,
  gradientMotion: 'animated',
  gradientPalette: 'ocean',
  gradientIntensity: 'bold',
  gradientReduced: false,
};

export const GRADIENT_PALETTES: ReadonlyArray<{ id: GradientPalette; label: string; swatch: string }> = [
  { id: 'ocean', label: 'Ocean', swatch: 'linear-gradient(135deg, #0a0f2e, #1a2bd6 45%, #3fd8e8 80%, #dcdcdc)' },
  { id: 'dusk', label: 'Dusk', swatch: 'linear-gradient(135deg, #1a1a2a, #5a5ad8 55%, #d6b0e0)' },
  { id: 'ember', label: 'Ember', swatch: 'linear-gradient(135deg, #2a0710, #c8143c 55%, #f5a040)' },
  { id: 'moss', label: 'Moss', swatch: 'linear-gradient(135deg, #07130d, #194a30 45%, #4a9256 75%, #c8da98)' },
  { id: 'twilight', label: 'Twilight', swatch: 'linear-gradient(135deg, #0c1424, #2c4a7a 45%, #c86a6a 75%, #f2c9a8)' },
  { id: 'glacier', label: 'Glacier', swatch: 'linear-gradient(135deg, #05111a, #12405a 45%, #62b2b4 75%, #c8dde0)' },
  { id: 'rose', label: 'Rose', swatch: 'linear-gradient(135deg, #210a17, #7a2350 45%, #d0587e 75%, #f6d2d6)' },
  { id: 'gold', label: 'Gold', swatch: 'linear-gradient(135deg, #1a1005, #5a390d 45%, #c08a28 75%, #e6ca84)' },
  { id: 'ink', label: 'Ink', swatch: 'linear-gradient(135deg, #07080c, #262a34 45%, #56607a 75%, #c4c9d2)' },
];

const VALID_PALETTES = new Set<string>(GRADIENT_PALETTES.map((p) => p.id));

/** True for a palette id this build knows (anything else falls back to Ocean). */
export function isGradientPalette(id: unknown): id is GradientPalette {
  return typeof id === 'string' && VALID_PALETTES.has(id);
}

export const ACCENTS: ReadonlyArray<{ id: AccentId; label: string; swatch: string }> = [
  { id: 'blue', label: 'Blue', swatch: 'var(--accent-blue)' },
  { id: 'indigo', label: 'Indigo', swatch: 'var(--accent-indigo)' },
  { id: 'purple', label: 'Purple', swatch: 'var(--accent-purple)' },
  { id: 'pink', label: 'Pink', swatch: 'var(--accent-pink)' },
  { id: 'orange', label: 'Orange', swatch: 'var(--accent-orange)' },
  { id: 'teal', label: 'Teal', swatch: 'var(--accent-teal)' },
];

const VALID_ACCENTS = new Set<string>(ACCENTS.map((a) => a.id));
const VALID_THEMES = new Set<string>(['auto', 'light', 'dark', 'black']);
const VALID_CARDS = new Set<string>(['classic', 'glass', 'paper']);
const VALID_FONTS = new Set<string>(['system', 'rounded', 'serif']);
const VALID_SIZES = new Set<string>(['sm', 'md', 'lg']);
const VALID_MOTIONS = new Set<string>(['full', 'reduced', 'off']);

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return null;
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function sanitizeSettings(input: unknown): AppearanceSettings {
  if (!input || typeof input !== 'object') return { ...DEFAULT_SETTINGS, easyDays: { ...DEFAULT_EASY_DAYS } };
  const raw = input as Record<string, unknown>;
  return {
    retention: typeof raw.retention === 'number' && raw.retention >= .7 && raw.retention <= .99 ? raw.retention : .9,
    loadBalance: typeof raw.loadBalance === 'boolean' ? raw.loadBalance : DEFAULT_SETTINGS.loadBalance,
    easyDays: sanitizeEasyDays(raw.easyDays),
    newPerDay: typeof raw.newPerDay === 'number' && Number.isFinite(raw.newPerDay) && raw.newPerDay >= 0 && raw.newPerDay <= 500 ? Math.round(raw.newPerDay) : DEFAULT_SETTINGS.newPerDay,
    reviewsPerDay: typeof raw.reviewsPerDay === 'number' && Number.isFinite(raw.reviewsPerDay) && raw.reviewsPerDay >= 1 && raw.reviewsPerDay <= 5000 ? Math.round(raw.reviewsPerDay) : null,
    pace: typeof raw.pace === 'string' && ['slow', 'medium', 'aggressive', 'exam', 'custom'].includes(raw.pace) ? (raw.pace as PacePreset) : DEFAULT_SETTINGS.pace,
    accent: typeof raw.accent === 'string' && VALID_ACCENTS.has(raw.accent)
      ? (raw.accent as AccentId)
      : DEFAULT_SETTINGS.accent,
    theme: typeof raw.theme === 'string' && VALID_THEMES.has(raw.theme)
      ? (raw.theme as ThemeMode)
      : DEFAULT_SETTINGS.theme,
    cardStyle: typeof raw.cardStyle === 'string' && VALID_CARDS.has(raw.cardStyle)
      ? (raw.cardStyle as CardStyle)
      : DEFAULT_SETTINGS.cardStyle,
    font: typeof raw.font === 'string' && VALID_FONTS.has(raw.font)
      ? (raw.font as FontFamily)
      : DEFAULT_SETTINGS.font,
    textSize: typeof raw.textSize === 'string' && VALID_SIZES.has(raw.textSize)
      ? (raw.textSize as TextSize)
      : DEFAULT_SETTINGS.textSize,
    motion: typeof raw.motion === 'string' && VALID_MOTIONS.has(raw.motion)
      ? (raw.motion as MotionSetting)
      : DEFAULT_SETTINGS.motion,
    gradientSurfaces: typeof raw.gradientSurfaces === 'boolean' ? raw.gradientSurfaces : DEFAULT_SETTINGS.gradientSurfaces,
    gradientBackground: typeof raw.gradientBackground === 'boolean' ? raw.gradientBackground : DEFAULT_SETTINGS.gradientBackground,
    gradientMotion: raw.gradientMotion === 'animated' || raw.gradientMotion === 'still' ? raw.gradientMotion : DEFAULT_SETTINGS.gradientMotion,
    gradientPalette: isGradientPalette(raw.gradientPalette) ? raw.gradientPalette : DEFAULT_SETTINGS.gradientPalette,
    gradientIntensity: raw.gradientIntensity === 'subtle' || raw.gradientIntensity === 'bold' ? raw.gradientIntensity : DEFAULT_SETTINGS.gradientIntensity,
    gradientReduced: typeof raw.gradientReduced === 'boolean' ? raw.gradientReduced : DEFAULT_SETTINGS.gradientReduced,
  };
}

export function loadSettings(storage?: Pick<Storage, 'getItem' | 'setItem'> | null): AppearanceSettings {
  const store = getStorage(storage);
  if (!store) return { ...DEFAULT_SETTINGS, easyDays: { ...DEFAULT_EASY_DAYS } };
  try {
    const raw = store.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, easyDays: { ...DEFAULT_EASY_DAYS } };
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS, easyDays: { ...DEFAULT_EASY_DAYS } };
  }
}

export function saveSettings(
  settings: AppearanceSettings,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    store.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore private-mode or quota errors.
  }
}

export function resolveMotion(
  setting: MotionSetting,
  prefersReducedMotion: boolean,
): EffectiveMotion {
  if (setting === 'off') return 'off';
  if (setting === 'reduced') return 'reduced';
  return prefersReducedMotion ? 'reduced' : 'full';
}

/** Gradients only move when the user wants it and nothing asks for reduced motion. */
export function resolveGradientMotion(setting: GradientMotion, effectiveMotion: EffectiveMotion): GradientMotion {
  return setting === 'animated' && effectiveMotion === 'full' ? 'animated' : 'still';
}

/**
 * What the app renders. Card style, font, app background and gradient intensity are no longer
 * offered: their stored (and synced) values are kept untouched and simply render as these defaults.
 * Gradient motion is still respected (an accessibility preference).
 */
export function renderedAppearance(settings: AppearanceSettings): AppearanceSettings {
  return { ...settings, cardStyle: 'classic', font: 'system', gradientBackground: false, gradientIntensity: 'bold' };
}

export function applyAppearance(
  stored: AppearanceSettings,
  prefersReducedMotion: boolean,
  root: HTMLElement = document.documentElement,
): EffectiveMotion {
  const settings = renderedAppearance(stored);
  const effectiveMotion = resolveMotion(settings.motion, prefersReducedMotion);
  root.dataset.accent = settings.accent;
  root.dataset.theme = settings.theme;
  root.dataset.cardStyle = settings.cardStyle;
  root.dataset.font = settings.font;
  root.dataset.textSize = settings.textSize;
  root.dataset.motion = effectiveMotion;
  root.dataset.gradient = settings.gradientSurfaces ? 'on' : 'off';
  root.dataset.gradientBg = settings.gradientBackground ? 'on' : 'off';
  root.dataset.gradientMotion = resolveGradientMotion(settings.gradientMotion, effectiveMotion);
  root.dataset.gradientPalette = settings.gradientPalette;
  root.dataset.gradientIntensity = settings.gradientIntensity;
  root.dataset.gradientReduced = settings.gradientReduced ? 'on' : 'off';
  return effectiveMotion;
}
