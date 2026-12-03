import { useEffect, useRef, useState } from 'react';
import { cachedForecast, peekForecast, type Forecast, type ForecastInput } from '../forecast';

/**
 * Forecast that follows its inputs live without blocking input: cached by key, recomputed after a
 * short debounce (so a slider drag doesn't queue a simulation per pixel). By default computes
 * synchronously on first mount so sheets never flash a loading state; callers whose forecast sits
 * below the fold (e.g. Settings) can pass `deferUncached = true` so Frame 0 paints immediately.
 */
export function useForecast(key: string, input: () => ForecastInput, delay = 60, deferUncached = false): Forecast | null {
  const latest = useRef(input);
  latest.current = input;
  const [state, setState] = useState<{ key: string; value: Forecast | null }>(() => {
    const hit = peekForecast(key);
    if (hit) return { key, value: hit };
    if (deferUncached) return { key: '', value: null };
    return { key, value: cachedForecast(key, input) };
  });
  useEffect(() => {
    if (state.key === key && state.value !== null) return;
    const hit = peekForecast(key);
    if (hit) {
      setState({ key, value: hit });
      return;
    }
    const wait = state.value === null ? 0 : delay;
    const t = setTimeout(() => setState({ key, value: cachedForecast(key, latest.current) }), wait);
    return () => clearTimeout(t);
  }, [key, delay, state.key, state.value]);
  return state.value;
}
