import { useRef, type ReactNode } from 'react';
import roomDesktopUrl from './clay/room-desktop.webp';
import roomPhoneUrl from './clay/room-phone.webp';
import { useOffscreenPause } from './useOffscreenPause';
import './game-art.css';

export interface RoomProps {
  children?: ReactNode;
  className?: string;
}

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
        <picture className="room-backdrop">
          <source media="(min-width: 768px)" srcSet={roomDesktopUrl} type="image/webp" />
          <img
            src={roomPhoneUrl}
            alt=""
            className="room-backdrop-img"
            decoding="async"
            loading="eager"
            draggable={false}
          />
        </picture>
        <i className="room-mote room-mote-first" />
        <i className="room-mote room-mote-second" />
        <i className="room-mote room-mote-third" />
      </div>
      <div className="room-puppy">{children}</div>
    </div>
  );
}
