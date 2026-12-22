import type { ReactNode } from 'react';
import day from './clay/room-day-desktop.webp';
import dayPhone from './clay/room-day-phone.webp';
import night from './clay/room-night-desktop.webp';
import nightPhone from './clay/room-night-phone.webp';
import './game-art.css';

export function Room({ children }: { children: ReactNode }) {
  return (
    <div className="room-art">
      <picture aria-hidden="true">
        <source media="(min-width: 480px)" srcSet={day} />
        <img src={dayPhone} alt="" draggable={false} />
      </picture>
      <picture aria-hidden="true" className="room-night">
        <source media="(min-width: 480px)" srcSet={night} />
        <img src={nightPhone} alt="" draggable={false} />
      </picture>
      <div className="room-puppy">{children}</div>
    </div>
  );
}
