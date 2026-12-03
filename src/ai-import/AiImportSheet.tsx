import type { ImportedData } from '../anki/types';
import type { ReviewEvent } from '../reviewLog';
import { Sheet } from '../ui';
import { AiImportFlow } from './AiImportFlow';

export function AiImportSheet({
  open,
  onClose,
  onExited,
  existing,
  events,
  onCommit,
  onOpenApkg,
}: {
  open: boolean;
  onClose: () => void;
  onExited?: () => void;
  existing: ImportedData | null;
  events: ReviewEvent[];
  onCommit: (data: ImportedData, events: ReviewEvent[]) => Promise<void>;
  onOpenApkg?: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      onExited={onExited}
      wide
      band={false}
      title="Import with your AI"
      subtitle="Turn lecture PDFs into flashcards with ChatGPT, Claude or Gemini"
    >
      <AiImportFlow
        existing={existing}
        events={events}
        onCommit={onCommit}
        onDone={onClose}
        doneLabel="Done"
        onOpenApkg={onOpenApkg}
      />
    </Sheet>
  );
}
