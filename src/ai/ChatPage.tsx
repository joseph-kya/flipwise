import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Subject } from '../demoSubjects';
import { useAiReady } from '../quiz/useAiReady';
import { cardDocuments, noteDocuments } from '../search/documents';
import { Button, Group } from '../ui';
import { PracticeHeader } from '../quiz/PracticeHeader';
import { askCards, chatCardDraft } from './chat';

type Turn = { question: string; reply: Awaited<ReturnType<typeof askCards>> };
export function ChatPage({
  subjects,
  subjectId,
  onDraft,
}: {
  subjects: readonly Subject[];
  subjectId?: string;
  onDraft: (draft: string) => void;
}) {
  const ready = useAiReady();
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const subject = subjects.find((item) => item.id === subjectId);
  const cards = useMemo(
    () => cardDocuments(subject ? [subject] : subjects),
    [subject, subjects],
  );

  const last = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!ready || !viewport) return;
    const update = () => {
      const height = Math.max(
        0,
        window.innerHeight - viewport.height - viewport.offsetTop,
      );
      dock.current?.style.setProperty('--chat-keyboard-inset', `${height}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [ready]);
  const starters = [
    ...new Set(
      cards
        .map((card) => card.title)
        .filter((title) => title.length > 6 && title.length < 82),
    ),
  ].slice(0, 3);
  useEffect(() => {
    if (turns.length) last.current?.scrollIntoView?.({ block: 'end' });
  }, [turns]);
  async function ask(event: FormEvent, starter = question) {
    event.preventDefault();
    const text = starter.trim();
    if (!ready || !text || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      const notes = await noteDocuments();
      const reply = await askCards(
        text,
        [...cards, ...notes],
        turns.flatMap((turn) =>
          turn.reply
            ? [{ question: turn.question, answer: turn.reply.text }]
            : [],
        ),
      );
      setTurns((previous) => [...previous, { question: text, reply }]);
      setQuestion('');
    } catch (error) {
      setNotice(
        error instanceof Error && error.name === 'AiUnavailable'
          ? error.message
          : 'AI could not respond. Try again or search your cards and notes.',
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className={`practice section-stack${ready ? ' chat-active' : ''}`}>
      <PracticeHeader
        title="Chat with your cards"
        subtitle="Ask a question and follow the answer back to your study material."
        backHref={subject ? `#/subjects/${subject.id}` : '#/practice/search'}
        backLabel={subject ? subject.name : 'Search'}
      />
      {!ready ? (
        <Group>
          <div className="practice-content">
            <p>
              Chat uses the optional AI power-up. You can still search your
              cards and notes.
            </p>
            <Button variant="primary" href="#/settings/ai">
              Set up AI power-up
            </Button>
            <Button variant="plain" href="#/practice/search">
              Search cards and notes
            </Button>
          </div>
        </Group>
      ) : (
        <>
          {!turns.length && (
            <section className="chat-starters" aria-label="Suggested questions">
              <h2>Start with a question</h2>
              {(starters.length
                ? starters
                : [
                    'What are the main ideas in my notes?',
                    'What should I review first?',
                  ]
              ).map((title) => {
                const prompt = title.endsWith('?') ? title : `Explain ${title}`;
                return (
                  <Button
                    key={title}
                    disabled={busy}
                    onClick={(event) => void ask(event, prompt)}
                  >
                    {prompt}
                  </Button>
                );
              })}
            </section>
          )}
          <div
            className="chat-history"
            aria-label="Conversation"
            aria-live="polite"
          >
            {turns.map(({ question: asked, reply }, index) => (
              <article key={index} className="chat-turn">
                <p className="chat-question">{asked}</p>
                <div
                  className="practice-content chat-answer"
                  ref={index === turns.length - 1 ? last : undefined}
                >
                  {reply ? (
                    <>
                      <p className="chat-reply">
                        {reply.text.split(/(\[\d+\])/g).map((part, i) => {
                          const match = /^\[(\d+)\]$/.exec(part);
                          const source =
                            match && reply.sources[Number(match[1]) - 1];
                          return source ? (
                            <a key={i} href={source.href} title={source.title}>
                              {part}
                            </a>
                          ) : (
                            part
                          );
                        })}
                      </p>
                      <p className="row-sub">
                        {reply.provider === 'gemini' ? 'Gemini' : 'OpenRouter'}{' '}
                        · {reply.model} ·{' '}
                        {reply.remaining === undefined
                          ? `${reply.used} requests here today`
                          : `about ${reply.remaining} left today`}
                      </p>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          onDraft(
                            chatCardDraft(
                              asked,
                              reply.text,
                              `${subject?.collectionLabel ?? 'Study'}::${subject?.name ?? 'Chat notes'}::Chat drafts`,
                            ),
                          )
                        }
                      >
                        Make a card from this
                      </Button>
                    </>
                  ) : (
                    <p>
                      No matching study material. Try a term from your cards or
                      notes.
                    </p>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div className="chat-dock" ref={dock}>
            <form
              className="chat-composer"
              onSubmit={(event) => void ask(event)}
            >
              <div className="chat-input-row">
                <textarea
                  aria-label="Ask a question"
                  placeholder="Ask a question…"
                  rows={1}
                  value={question}
                  maxLength={700}
                  onChange={(event) => setQuestion(event.target.value)}
                />
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={busy || !question.trim()}
                >
                  {busy ? 'Asking…' : 'Ask'}
                </button>
              </div>
              <p className="row-sub" role="status">
                {notice ||
                  (busy
                    ? 'Looking through your study material…'
                    : 'Your recent conversation and matching excerpts go to your selected AI provider.')}
              </p>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
