// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PowerUpPage } from './PowerUpPage';
import { OPENROUTER_DEFAULT_MODEL } from './providers';
import { setKey, writeLocal } from './storage';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
  await setKey('gemini');
  await setKey('openrouter');
  await writeLocal('settings', undefined);
});

async function mountPage() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PowerUpPage subjects={[]} />));
  // Allow async storage reads and model fetch effects to settle.
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
  return host;
}

describe('PowerUpPage', () => {
  it('migrates old provider=gemini to Automatic and resolves Chat, Quiz and Test me to OpenRouter Gemma default', async () => {
    await setKey('gemini', 'fake-gemini-key');
    await setKey('openrouter', 'fake-openrouter-key');
    await writeLocal('settings', {
      enabled: true,
      provider: 'gemini',
      models: {},
      migrated: ['lite-to-automatic'],
    });

    const fetchMock = vi.fn((url: string) => {
      if (String(url).includes('openrouter.ai/api/v1/models')) {
        return Promise.resolve(
          Response.json({
            data: [
              {
                id: 'google/gemma-4-31b-it:free',
                name: 'Google: Gemma 4 31B (free)',
                supported_parameters: ['structured_outputs'],
              },
              {
                id: OPENROUTER_DEFAULT_MODEL,
                name: 'Google: Gemma 4 26B A4B (free)',
                supported_parameters: ['structured_outputs'],
              },
            ],
          }),
        );
      }
      return Promise.resolve(
        Response.json({
          models: [
            {
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const el = await mountPage();

    const providerBtn = el.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label^="Provider:"]',
    );
    expect(providerBtn?.getAttribute('aria-label')).toBe('Provider: Automatic');
    expect(el.textContent).toContain('Using OpenRouter');

    for (const label of ['Chat', 'Quiz', 'Test me']) {
      const btn = el.querySelector<HTMLButtonElement>(
        `button[role="combobox"][aria-label^="${label}:"]`,
      );
      expect(btn?.getAttribute('aria-label')).toBe(
        `${label}: Automatic (Google: Gemma 4 26B A4B (free))`,
      );
    }

    // Should never have fetched Gemini models when OpenRouter is active.
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('generativelanguage.googleapis.com'),
      ),
    ).toBe(false);
  });

  it('respects an explicit Gemini pick made after migration', async () => {
    await setKey('gemini', 'fake-gemini-key');
    await setKey('openrouter', 'fake-openrouter-key');
    await writeLocal('settings', {
      enabled: true,
      provider: 'gemini',
      models: {},
      migrated: ['lite-to-automatic', 'provider-to-auto'],
    });

    const fetchMock = vi.fn((url: string) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return Promise.resolve(
          Response.json({
            models: [
              {
                name: 'models/gemini-3.8-flash',
                displayName: 'Gemini 3.8 Flash',
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/gemini-3.5-flash-lite',
                displayName: 'Gemini 3.5 Flash Lite',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
          }),
        );
      }
      return Promise.resolve(Response.json({ data: [] }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const el = await mountPage();

    const providerBtn = el.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label^="Provider:"]',
    );
    expect(providerBtn?.getAttribute('aria-label')).toBe('Provider: Gemini');

    const chatBtn = el.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label^="Chat:"]',
    );
    expect(chatBtn?.getAttribute('aria-label')).toBe(
      'Chat: Automatic (Gemini 3.8 Flash)',
    );
    const testBtn = el.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label^="Test me:"]',
    );
    expect(testBtn?.getAttribute('aria-label')).toBe(
      'Test me: Automatic (Gemini 3.5 Flash Lite)',
    );
  });
});
