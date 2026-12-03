import { describe, expect, it } from 'vitest';
import { shortAutoLabel, shortModelName } from './shortLabels';

describe('shortModelName', () => {
  it('strips a leading vendor prefix', () => {
    expect(shortModelName('Google: Gemma 4 31B')).toBe('Gemma 4 31B');
    expect(shortModelName('NVIDIA: Nemotron 3.5 Super VL')).toBe(
      'Nemotron 3.5 Super VL',
    );
  });

  it('strips a trailing (free) in any case', () => {
    expect(shortModelName('Gemma 4 26B (free)')).toBe('Gemma 4 26B');
    expect(shortModelName('Gemma 4 26B (Free)')).toBe('Gemma 4 26B');
  });

  it('strips both together', () => {
    expect(shortModelName('Google: Gemma 4 26B A4B (free)')).toBe(
      'Gemma 4 26B A4B',
    );
  });

  it('leaves names without a prefix or marker alone', () => {
    expect(shortModelName('Gemini 3.8 Flash')).toBe('Gemini 3.8 Flash');
    expect(shortModelName('Model (free tier) 2')).toBe('Model (free tier) 2');
  });

  it('only strips the first prefix and never returns an empty label', () => {
    expect(shortModelName('A: B: C')).toBe('B: C');
    expect(shortModelName('(free)')).toBe('(free)');
  });
});

describe('shortAutoLabel', () => {
  it('prefixes the shortened default with Auto', () => {
    expect(shortAutoLabel('Google: Gemma 4 26B A4B (free)')).toBe(
      'Auto · Gemma 4 26B A4B',
    );
    expect(shortAutoLabel('Gemini 3.5 Flash Lite')).toBe(
      'Auto · Gemini 3.5 Flash Lite',
    );
  });
});
