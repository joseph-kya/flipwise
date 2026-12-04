export function PawGlyph({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <ellipse cx="6.2" cy="9.4" rx="2.1" ry="2.6" transform="rotate(-18 6.2 9.4)" />
      <ellipse cx="10" cy="5.8" rx="2.1" ry="2.7" />
      <ellipse cx="14.6" cy="5.9" rx="2.1" ry="2.7" />
      <ellipse cx="18.3" cy="9.6" rx="2.1" ry="2.6" transform="rotate(18 18.3 9.6)" />
      <path d="M12.3 11.2c-3.4 0-6.4 3.6-6.4 6.3 0 1.9 1.4 2.9 3.1 2.9 1.4 0 2.1-.7 3.3-.7s1.9.7 3.3.7c1.7 0 3.1-1 3.1-2.9 0-2.7-3-6.3-6.4-6.3z" />
    </svg>
  );
}
