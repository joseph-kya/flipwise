import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react';
import { Button } from '../ui';
import { formatRelativeDate, type ChatThread } from './chatStore';

const SWIPE_WIDTH = 80;
const SWIPE_SNAP_THRESHOLD = 36;

const TrashIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 6h18" />
    <path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6" />
    <path d="M6 6l1 13.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 6" />
  </svg>
);

function ThreadRow({
  thread,
  active,
  confirming,
  swiped,
  onSelect,
  onSwipeChange,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  thread: ChatThread;
  active: boolean;
  confirming: boolean;
  swiped: boolean;
  onSelect: () => void;
  onSwipeChange: (open: boolean) => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const touchRef = useRef<{
    x: number;
    y: number;
    base: number;
    axis: 'undecided' | 'x' | 'y';
  } | null>(null);

  const offset = dragOffset !== null ? dragOffset : swiped ? -SWIPE_WIDTH : 0;

  function handleTouchStart(event: TouchEvent) {
    if (confirming || event.touches.length !== 1) return;
    const t = event.touches[0];
    touchRef.current = {
      x: t.clientX,
      y: t.clientY,
      base: swiped ? -SWIPE_WIDTH : 0,
      axis: 'undecided',
    };
  }

  function handleTouchMove(event: TouchEvent) {
    const state = touchRef.current;
    if (!state || event.touches.length !== 1) return;
    const t = event.touches[0];
    const dx = t.clientX - state.x;
    const dy = t.clientY - state.y;

    if (state.axis === 'undecided') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      state.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
    }
    if (state.axis !== 'x') return;

    const next = Math.max(-SWIPE_WIDTH - 12, Math.min(0, state.base + dx));
    setDragOffset(next);
  }

  function handleTouchEnd() {
    const state = touchRef.current;
    touchRef.current = null;
    if (!state || state.axis !== 'x') {
      setDragOffset(null);
      return;
    }
    const finalOffset = dragOffset ?? state.base;
    setDragOffset(null);
    onSwipeChange(finalOffset <= -SWIPE_SNAP_THRESHOLD);
  }

  function handleConfirmKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onCancelDelete();
    }
  }

  if (confirming) {
    return (
      <li className="chat-thread-item is-confirming" onKeyDown={handleConfirmKeyDown}>
        <div className="chat-thread-confirm" role="group" aria-label={`Confirm deleting ${thread.title}`}>
          <p className="chat-thread-confirm-text">
            Delete “{thread.title}”?
          </p>
          <div className="chat-thread-confirm-actions">
            <Button variant="secondary" className="btn-compact" onClick={onCancelDelete}>
              Cancel
            </Button>
            <Button variant="destructive" className="btn-compact" onClick={onConfirmDelete}>
              Delete
            </Button>
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className={`chat-thread-item${active ? ' is-active' : ''}${swiped ? ' is-swiped' : ''}${dragOffset !== null ? ' is-dragging' : ''}`}>
      <div className="chat-thread-swipe-backdrop" aria-hidden={!swiped}>
        <button
          type="button"
          className="chat-thread-swipe-delete"
          tabIndex={swiped ? 0 : -1}
          onClick={() => {
            onSwipeChange(false);
            onRequestDelete();
          }}
        >
          Delete
        </button>
      </div>
      <div
        className={`chat-thread-row${dragOffset !== null ? ' is-dragging' : ''}`}
        style={offset ? { transform: `translate3d(${offset}px, 0, 0)` } : undefined}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        <button
          type="button"
          className="chat-thread-select"
          aria-current={active ? 'true' : undefined}
          onClick={() => {
            if (swiped) {
              onSwipeChange(false);
              return;
            }
            onSelect();
          }}
        >
          <span className="chat-thread-title">{thread.title}</span>
          <span className="chat-thread-date">{formatRelativeDate(thread.updatedAt)}</span>
        </button>
        <button
          type="button"
          className="chat-thread-delete"
          aria-label={`Delete chat: ${thread.title}`}
          title="Delete chat"
          onClick={onRequestDelete}
        >
          <TrashIcon />
        </button>
      </div>
    </li>
  );
}

export function ChatThreadList({
  id,
  threads,
  activeId,
  onSelect,
  onDelete,
}: {
  id?: string;
  threads: readonly ChatThread[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [swipedId, setSwipedId] = useState<string | null>(null);

  useEffect(() => {
    if (confirmId && !threads.some((t) => t.id === confirmId)) setConfirmId(null);
    if (swipedId && !threads.some((t) => t.id === swipedId)) setSwipedId(null);
  }, [threads, confirmId, swipedId]);

  if (!threads.length) return null;

  return (
    <nav id={id} className="chat-threads-panel" aria-label="Past chats">
      <div className="chat-threads-head">
        <span className="chat-threads-heading">Past chats</span>
        <span className="chat-threads-count tabular">{threads.length}</span>
      </div>
      <ul className="chat-threads-list">
        {threads.map((thread) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            active={thread.id === activeId}
            confirming={confirmId === thread.id}
            swiped={swipedId === thread.id}
            onSelect={() => {
              setConfirmId(null);
              setSwipedId(null);
              onSelect(thread.id);
            }}
            onSwipeChange={(open) => setSwipedId(open ? thread.id : swipedId === thread.id ? null : swipedId)}
            onRequestDelete={() => {
              setSwipedId(null);
              setConfirmId(thread.id);
            }}
            onCancelDelete={() => setConfirmId(null)}
            onConfirmDelete={() => {
              setConfirmId(null);
              setSwipedId(null);
              onDelete(thread.id);
            }}
          />
        ))}
      </ul>
    </nav>
  );
}
