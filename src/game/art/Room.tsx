import { useId, type ReactNode } from 'react';
import './game-art.css';

export interface RoomProps {
  children?: ReactNode;
  className?: string;
}

export function Room({ children, className }: RoomProps) {
  const id = `room${useId()}`;
  return <div className={['room-art', className].filter(Boolean).join(' ')}>
    <div className="room-scene" aria-hidden="true">
      <div className="room-wall"/>
      <svg className="room-window" viewBox="0 0 270 282" fill="none">
        <defs>
          <linearGradient id={`${id}-sky`} x2="0" y2="1">
            <stop stopColor="#829f9f"/><stop offset=".62" stopColor="#d0c8ab"/><stop offset="1" stopColor="#fce2ac"/>
          </linearGradient>
          <clipPath id={`${id}-glass`}><path d="M37 228V121a98 98 0 0 1 196 0v107Z"/></clipPath>
        </defs>
        <path d="M21 242V119a114 114 0 0 1 228 0v123Z" fill="#844b41" opacity=".19" transform="translate(6 7)"/>
        <path d="M24 238V119a111 111 0 0 1 222 0v119Z" fill="#aa6650" stroke="#af6f55" strokeWidth="2"/>
        <g clipPath={`url(#${id}-glass)`}>
          <path d="M36 21h200v209H36z" fill={`url(#${id}-sky)`}/>
          <circle cx="181" cy="106" r="31" fill="#ffeac1" opacity=".34"/>
          <circle cx="181" cy="106" r="23" fill="#fff0bd"/>
          <path d="M23 171Q61 144 106 164T172 169T252 148V237H23Z" fill="#9ba998"/>
          <path d="M19 195Q74 166 117 190T192 187T257 179V238H19Z" fill="#7e9892"/>
          <path d="M25 218Q88 189 146 211T245 201v32H25Z" fill="#607f7d"/>
          <path d="M37 86q27-7 54-3m56 55q36 5 80-5" stroke="#fff4d0" strokeWidth="2" opacity=".53" strokeLinecap="round"/>
          <path d="M66 21H104L43 230H28Zm92 0h12l-60 209H98Z" fill="#fff2cb" opacity=".16"/>
        </g>
        <path d="M36 229V121a99 99 0 0 1 198 0v108ZM135 22v206M37 126h196" stroke="#f6c193" strokeWidth="8"/>
        <path d="M30 226V118a105 105 0 0 1 210 0v108" stroke="#ffdab0" strokeWidth="2.2" strokeLinecap="round"/>
        <rect x="14" y="229" width="242" height="13" rx="3.5" fill="#b57559"/>
        <rect x="9" y="226" width="252" height="9" rx="4" fill="#ffcea0"/>
      </svg>
      <svg className="room-print" viewBox="0 0 96 114" fill="none">
        <rect x="10" y="8" width="79" height="102" rx="3" fill="#9b5b4b" opacity=".22"/>
        <rect x="5" y="3" width="79" height="102" rx="3" fill="#975942"/>
        <rect x="10" y="8" width="69" height="92" rx="1" fill="#ffe2b7"/>
        <rect x="17" y="15" width="55" height="78" fill="#f3c98f"/>
        <path d="M24 85V42a20.5 20.5 0 0 1 41 0v43Z" fill="#d8886b"/>
        <circle cx="51" cy="42" r="10" fill="#ffe5a7"/>
        <path d="M24 70q12-21 26-11t15-4v30H24Z" fill="#6d9387"/>
        <path d="M24 76q12-6 22-4t19-7v20H24Z" fill="#4a726e"/>
        <path d="M9 99V7h70" stroke="#ffd19e" strokeWidth="1.5" opacity=".62"/>
      </svg>
      <div className="room-floor"/>
      <div className="room-baseboard"/>
      <div className="room-light"/>
      <div className="room-rug"/>
      <svg className="room-plant" viewBox="0 0 132 191" fill="none">
        <defs>
          <linearGradient id={`${id}-pot`} x2=".95" y2=".38">
            <stop stopColor="#ffcb94"/><stop offset=".51" stopColor="#d98e68"/><stop offset="1" stopColor="#a65747"/>
          </linearGradient>
          <linearGradient id={`${id}-leaf`} x2=".7" y2="1">
            <stop stopColor="#a9b48a"/><stop offset="1" stopColor="#4c766d"/>
          </linearGradient>
        </defs>
        <ellipse cx="70" cy="174" rx="48" ry="9" fill="#6e403a" opacity=".26"/>
        <path d="M65 138Q57 81 31 54m35 82q6-57 33-80M64 133Q65 69 63 32m2 103q-10-33-36-45m37 43q12-24 34-32" stroke="#547b69" strokeWidth="2.5" strokeLinecap="round"/>
        <g fill={`url(#${id}-leaf)`} stroke="#547b69" strokeWidth="1">
          <path d="M62 65C43 44 51 24 65 13Q85 38 62 65Z"/>
          <path d="M51 83C27 82 12 65 14 42Q45 44 51 83Z"/>
          <path d="M80 81C80 59 98 40 119 42Q114 72 80 81Z"/>
          <path d="M50 110C26 114 14 101 9 84Q39 77 50 110Z"/>
          <path d="M78 115Q93 84 121 90Q116 113 78 115Z"/>
        </g>
        <path d="M62 59q4-20 3-37M44 76 22 51m65 24 24-25M45 106 16 88m68 24 27-16" stroke="#c8cb9d" opacity=".56" strokeWidth="1.2"/>
        <path d="m36 133 7 31q2 11 22 11t24-11l7-31Z" fill={`url(#${id}-pot)`} stroke="#a75b46" strokeWidth="1.4"/>
        <ellipse cx="66" cy="133" rx="31" ry="8" fill="#eaa678" stroke="#a75b46" strokeWidth="1.4"/>
        <ellipse cx="66" cy="132" rx="25" ry="5" fill="#785343"/>
        <path d="M47 148q3 14 5 17m3-20 4 22m5-21 1 23m7-23-1 22m8-24-2 21" stroke="#ffcea0" strokeWidth="1.2" opacity=".45" strokeLinecap="round"/>
      </svg>
      <i className="room-mote room-mote-first"/>
      <i className="room-mote room-mote-second"/>
      <i className="room-mote room-mote-third"/>
    </div>
    <div className="room-puppy">{children}</div>
  </div>;
}
