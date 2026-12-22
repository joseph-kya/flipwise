import { useRef, type ReactNode } from 'react';
import roomDayDesktopUrl from './clay/room-day-desktop.webp';
import roomDayPhoneUrl from './clay/room-day-phone.webp';
import roomNightDesktopUrl from './clay/room-night-desktop.webp';
import roomNightPhoneUrl from './clay/room-night-phone.webp';
import { useOffscreenPause } from './useOffscreenPause';
import './game-art.css';

export interface RoomProps {
  children?: ReactNode;
  className?: string;
}

/**
 * Dual-atmosphere 3D soft-clay diorama room.
 * Renders matched sunlit Day and lamp-lit Night rooms that smoothly adapt to
 * light/dark theme (system preference or explicit Flipwise theme setting).
 */
export function Room({ children, className }: RoomProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const paused = useOffscreenPause(rootRef);

  return (
    <div
      ref={rootRef}
      className={['room-art', className].filter(Boolean).join(' ')}
      data-paused={paused ? 'true' : undefined}
    >
      <div className="room-scene" aria-hidden="true">
        <picture className="room-backdrop room-layer-day">
          <source media="(min-width: 768px)" srcSet={roomDayDesktopUrl} type="image/webp" />
          <img
            src={roomDayPhoneUrl}
            alt=""
            className="room-backdrop-img"
            decoding="async"
            loading="eager"
            draggable={false}
          />
        </picture>
        <picture className="room-backdrop room-layer-night">
          <source media="(min-width: 768px)" srcSet={roomNightDesktopUrl} type="image/webp" />
          <img
            src={roomNightPhoneUrl}
            alt=""
            className="room-backdrop-img"
            decoding="async"
            loading="lazy"
            draggable={false}
          />
        </picture>
        <div className="room-ambient-glow" />
        <div className="room-top-scrim" />
      </div>
      <div className="room-puppy">{children}</div>
    </div>
  );
}
