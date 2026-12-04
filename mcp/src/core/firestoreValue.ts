/** JS value -> Firestore REST v1 `Value` (inverse of fromFirestoreValue in decoder.ts). */
import type { FirestoreRestValue } from './decoder.js';

export function toFirestoreValue(value: unknown): FirestoreRestValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Cannot store non-finite number ${value}`);
    return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (typeof value === 'object') return { mapValue: { fields: toFirestoreFields(value as Record<string, unknown>) } };
  throw new Error(`Cannot store value of type ${typeof value}`);
}

/** Undefined entries are dropped (like the app's `ignoreUndefinedProperties`). */
export function toFirestoreFields(data: Record<string, unknown>): Record<string, FirestoreRestValue> {
  const out: Record<string, FirestoreRestValue> = {};
  for (const [k, v] of Object.entries(data)) if (v !== undefined) out[k] = toFirestoreValue(v);
  return out;
}
