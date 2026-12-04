// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allCards, type ImportedData } from '../anki/types';
import { AiImportFlow } from './AiImportFlow';
import { AiImportSheet } from './AiImportSheet';
import { AI_IMPORT_PROMPT } from './prompt';
import { loadSources } from '../sources/store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: ReturnType<typeof createRoot>[] = [];

function mountFlow(existing: ImportedData | null = null) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  const committed: ImportedData[] = [];
  const onDone = vi.fn();

  act(() => {
    root.render(
      <AiImportFlow
        existing={existing}
        events={[]}
        onCommit={async (data) => {
          committed.push(data);
        }}
        onDone={onDone}
      />,
    );
  });

  const findButton = (re: RegExp) => {
    const btn = Array.from(el.querySelectorAll('button')).find((b) => re.test(b.textContent ?? ''));
    if (!btn) throw new Error(`Button matching ${re} not found`);
    return btn;
  };

  const setTextarea = (value: string) => {
    const ta = el.querySelector<HTMLTextAreaElement>('textarea.ai-paste-textarea');
    if (!ta) throw new Error('Paste textarea not found');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(ta, value);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  return { el, committed, onDone, findButton, setTextarea };
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = '';
});

describe('AiImportFlow', () => {
  it('copies the master prompt on click and shows manual fallback if clipboard fails', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    const flow = mountFlow();
    await act(async () => {
      flow.findButton(/Copy prompt/).click();
    });
    expect(writeText).toHaveBeenCalledWith(AI_IMPORT_PROMPT);
    expect(flow.el.textContent).toContain('Copied');

    writeText.mockRejectedValueOnce(new Error('denied'));
    await act(async () => {
      flow.findButton(/Copied|Copy prompt/).click();
    });
    expect(flow.el.querySelector('textarea.ai-manual-textarea')).not.toBeNull();
  });

  it('validates pasted sample cards, previews decks & samples, and commits through mergeImport', async () => {
    const sample = readFileSync(resolve('docs/ai-import-sample.txt'), 'utf8');
    const flow = mountFlow();

    flow.setTextarea(sample);
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(flow.el.textContent).toContain('Found 6 cards across 2 lectures');
    act(() => {
      flow.findButton(/Preview cards/).click();
    });

    expect(flow.el.textContent).toContain('6 new cards');
    expect(flow.el.textContent).toContain('Cell Biology');
    expect(flow.el.textContent).toContain('Microeconomics');
    expect(flow.el.textContent).toContain('Sample cards (3 of 6)');

    await act(async () => {
      flow.findButton(/Confirm import/).click();
    });

    expect(flow.committed).toHaveLength(1);
    expect(allCards(flow.committed[0])).toHaveLength(6);
    expect(flow.el.textContent).toContain('Cards added');
  });

  it('imports a two-part file: cards as usual, notes saved to the same course', async () => {
    const sample = readFileSync(resolve('docs/ai-import-sample-with-notes.md'), 'utf8');
    const flow = mountFlow();
    flow.setTextarea(sample);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(flow.el.textContent).toContain('Found 2 cards across 1 lecture · notes for 3 slides');
    act(() => {
      flow.findButton(/Preview cards/).click();
    });
    vi.useRealTimers(); // fake-indexeddb completes on real timers
    await act(async () => {
      flow.findButton(/Confirm import/).click();
    });
    await vi.waitFor(() => expect(flow.el.textContent).toContain('Notes saved · 3 slides'));
    expect(allCards(flow.committed[0])).toHaveLength(2);
    const sources = await loadSources();
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ subjectId: flow.committed[0].subjects[0].id, title: 'L05 Elasticity' });
  });

  it('shows line-numbered truncation error and lets user import complete cards', async () => {
    const truncated = [
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Physics::L01 Motion',
      'Q: First law?',
      'A: Inertia.',
      'Q: Second law?',
      'A: F = ma.',
      'Q: Third law?',
      'A: Equal and opp',
    ].join('\n');

    const flow = mountFlow();
    flow.setTextarea(truncated);
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(flow.el.textContent).toContain('Line 8');
    expect(flow.el.textContent).toContain('Import the 2 complete cards');

    act(() => {
      flow.findButton(/Import the 2 complete cards/).click();
    });
    await act(async () => {
      flow.findButton(/Confirm import/).click();
    });

    expect(flow.committed).toHaveLength(1);
    expect(allCards(flow.committed[0])).toHaveLength(2);
  });

  it('offers automatic fix for double-escaped LaTeX', () => {
    const doubled = [
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Math::L01',
      'Q: What is \\\\(\\alpha\\\\)?',
      'A: \\\\[\\\\frac{1}{2}\\\\]',
      'END FLIPWISE CARDS',
    ].join('\n');

    const flow = mountFlow();
    flow.setTextarea(doubled);
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(flow.el.textContent).toContain('Fix automatically');
    act(() => {
      flow.findButton(/Fix automatically/).click();
    });
    expect(flow.el.textContent).not.toContain('Fix automatically');
    expect(flow.el.textContent).toContain('Found 1 card across 1 lecture');
  });

  it('links the other ways in to the one Add cards home', () => {
    const flow = mountFlow();
    const hrefs = Array.from(flow.el.querySelectorAll('.ai-advanced-disclosure a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['#/add', '#/add/advanced']);
  });
});

describe('AiImportSheet', () => {
  it('keeps the sheet Done until the done step, then only the flow Done', async () => {
    document.documentElement.dataset.motion = 'off';
    const onClose = vi.fn();
    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    roots.push(root);
    act(() => {
      root.render(
        <AiImportSheet open existing={null} events={[]} onClose={onClose} onCommit={async () => {}} />,
      );
    });
    const doneButtons = () =>
      Array.from(document.body.querySelectorAll('button')).filter((b) => b.textContent?.trim() === 'Done');
    expect(doneButtons()).toHaveLength(1); // compose: sheet footer is the only close

    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    const ta = document.body.querySelector<HTMLTextAreaElement>('textarea.ai-paste-textarea')!;
    act(() => {
      setter.call(ta, readFileSync(resolve('docs/ai-import-sample.txt'), 'utf8'));
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      vi.advanceTimersByTime(250);
    });
    const click = (re: RegExp) =>
      Array.from(document.body.querySelectorAll('button')).find((b) => re.test(b.textContent ?? ''))!.click();
    act(() => click(/Preview cards/));
    expect(doneButtons()).toHaveLength(1); // preview: still the sheet footer
    await act(async () => click(/Confirm import/));

    expect(document.body.textContent).toContain('Cards added');
    const done = doneButtons();
    expect(done).toHaveLength(1);
    expect(done[0].closest('.ai-done-actions')).not.toBeNull();
    act(() => done[0].click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
