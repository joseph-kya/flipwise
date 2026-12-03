import type { Rating } from '../reviewLog';

const RATINGS: ReadonlyArray<{ key: Rating; label: string }> = [
  { key: 'again', label: 'Again' },
  { key: 'hard', label: 'Hard' },
  { key: 'good', label: 'Good' },
  { key: 'easy', label: 'Easy' },
];

export function RatingButtons({
  rate,
  saving,
  ratingIntervals,
}: {
  rate: (rating: Rating) => void | Promise<void>;
  saving: boolean;
  ratingIntervals?: Partial<Record<Rating, string>> | null;
}) {
  return (
    <div className="ratings-bar" role="group" aria-label="Rate your recall">
      <div className="ratings-grid">
        {RATINGS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className={`rating-btn rating-${key}`}
            disabled={saving}
            onClick={() => void rate(key)}
          >
            {label}
            {ratingIntervals && (
              <small className="rating-interval">
                {ratingIntervals?.[key]}
              </small>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
