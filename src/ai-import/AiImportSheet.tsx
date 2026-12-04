import { useState } from 'react';
import type { ImportedData } from '../anki/types';
import type { ReviewEvent } from '../reviewLog';
import { Sheet } from '../ui';
import { AiImportFlow } from './AiImportFlow';

export function AiImportSheet({
  open,
  initialDraft,
  onClose,
  onExited,
  existing,
  events,
  onCommit,
  onOpenApkg,
}: {
  open: boolean;
  initialDraft?: string;
  onClose: () => void;
  onExited?: () => void;
  existing: ImportedData | null;
  events: ReviewEvent[];
  /** `base`: the `existing` blob `data` was merged from, so storage can rebase onto newer data. */
  onCommit: (data: ImportedData, events: ReviewEvent[], base?: ImportedData | null) => Promise<void>;
  onOpenApkg?: () => void;
}) {
  // The done step has its own primary Done, so the sheet's default footer would be a second one.
  const [done, setDone] = useState(false);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      onExited={onExited}
      wide
      footer={!done}
      band={false}
      title="Import with your AI"
      subtitle={initialDraft ? "Review and edit your draft card" : "Turn lecture PDFs into flashcards with ChatGPT, Claude or Gemini"}
    >
      <AiImportFlow
        key={initialDraft ?? "import"}
        initialDraft={initialDraft}
        existing={existing}
        events={events}
        onCommit={onCommit}
        onDone={onClose}
        doneLabel="Done"
        onStepChange={(step) => setDone(step === 'done')}
        onOpenApkg={onOpenApkg}
      />
    </Sheet>
  );
}
