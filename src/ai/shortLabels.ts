/**
 * Closed-state (trigger) labels for Settings selects. The open menu keeps the
 * full label; these only exist so values fit on a 390px row without ellipsis.
 */

/** Leading "Vendor:" prefix, e.g. "Google: ", "NVIDIA: ", "Meta Llama: ". */
const VENDOR_PREFIX = /^[^:]{1,30}:\s+/;
/** Trailing "(free)" / "(Free)" marker. */
const FREE_SUFFIX = /\s*\(free\)\s*$/i;

/** "Google: Gemma 4 26B A4B (free)" → "Gemma 4 26B A4B". */
export function shortModelName(name: string): string {
  const short = name.replace(VENDOR_PREFIX, '').replace(FREE_SUFFIX, '').trim();
  return short || name.trim();
}

/** The Automatic row's trigger: "Auto · Gemma 4 26B A4B". */
export function shortAutoLabel(defaultModelName: string): string {
  return `Auto · ${shortModelName(defaultModelName)}`;
}
