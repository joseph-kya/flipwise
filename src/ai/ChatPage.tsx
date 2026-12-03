import { useMemo, useRef, useState, type FormEvent } from 'react';
import type { Subject } from '../demoSubjects';
import { useAiReady } from '../quiz/useAiReady';
import { cardDocuments, noteDocuments } from '../search/documents';
import { Button, Group, PageHeader } from '../ui';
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

  async function ask(event: FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!ready || !text || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      const notes = await noteDocuments();
      const reply = await askCards(text, [...cards, ...notes]);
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
    <div className="practice section-stack">
      <PageHeader
        title="Chat with your cards"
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
          {turns.map(({ question: asked, reply }, index) => (
            <Group key={index}>
              <div className="practice-content">
                <h2>{asked}</h2>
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
                      {reply.provider === 'gemini' ? 'Gemini' : 'OpenRouter'} ·{' '}
                      {reply.model} ·{' '}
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
            </Group>
          ))}
          <form className="section-stack" onSubmit={ask}>
            <label>
              Ask a question
              <textarea
                value={question}
                maxLength={700}
                onChange={(event) => setQuestion(event.target.value)}
              />
            </label>
            <p className="row-sub">
              Your question and up to five matching card or note excerpts go to
              your selected provider.
            </p>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy || !question.trim()}
            >
              {busy ? 'Looking through your cards…' : 'Ask'}
            </button>
          </form>
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </div>
  );
}
