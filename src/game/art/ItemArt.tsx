import { useId } from 'react';
import { bossRewardById, itemById } from '../catalog';
import { Cosmetic, CosmeticPaint } from './Cosmetic';
import './game-art.css';

export interface ItemArtProps {
  id: string;
  size?: number;
  className?: string;
}

const biscuit = 'M22 22C15 16 7 22 9 29Q10 35 17 36C12 42 17 49 24 48Q30 47 32 41L67 41Q72 49 79 46C86 43 84 36 80 34C88 31 88 23 82 20Q74 16 68 25H31Q26 25 22 22Z';

const kernels = [
  [27, 46, 5, -12], [35, 40, 6, 25], [45, 37, 5, -10], [55, 39, 6, 22],
  [65, 41, 5, -15], [72, 47, 5, 23], [61, 49, 5, -4], [49, 47, 6, 12],
  [38, 48, 5, -26], [31, 51, 5, 9], [54, 53, 5, -18], [43, 53, 5, 23],
];

export function ItemArt({ id, size = 72, className }: ItemArtProps) {
  const uid = `item${useId()}`;
  const paint = (name: string) => `url(#${uid}-${name})`;
  const item = itemById(id) ?? bossRewardById(id);
  if (!item) return null;
  const isTrophy = 'rewardKind' in item && item.rewardKind === 'trophy';

  return <svg className={['item-art', className].filter(Boolean).join(' ')} role="img"
    aria-labelledby={`${uid}-title`} width={size} height={size} viewBox="0 0 100 100">
    <title id={`${uid}-title`}>{item.name}</title>
    <defs>
      <CosmeticPaint id={uid}/>
      <linearGradient id={`${uid}-biscuit`} x2=".28" y2="1">
        <stop stopColor="#ffe2a6"/><stop offset=".48" stopColor="#e9ac64"/><stop offset="1" stopColor="#c47b42"/>
      </linearGradient>
      <linearGradient id={`${uid}-ivory`} x2=".3" y2="1">
        <stop stopColor="#fff8d9"/><stop offset=".55" stopColor="#ffe4b9"/><stop offset="1" stopColor="#d6a177"/>
      </linearGradient>
      <linearGradient id={`${uid}-kibble`} x2=".45" y2="1">
        <stop stopColor="#d79b65"/><stop offset=".52" stopColor="#ac663d"/><stop offset="1" stopColor="#743e2e"/>
      </linearGradient>
      <linearGradient id={`${uid}-meat`} x2=".4" y2="1">
        <stop stopColor="#f79583"/><stop offset=".52" stopColor="#d96663"/><stop offset="1" stopColor="#963c4c"/>
      </linearGradient>
      <linearGradient id={`${uid}-foam`} x2=".2" y2="1">
        <stop stopColor="#fffdf5"/><stop offset="1" stopColor="#b5dbd3"/>
      </linearGradient>
      <radialGradient id={`${uid}-shadow`}>
        <stop stopColor="#63383a" stopOpacity=".25"/><stop offset="1" stopColor="#63383a" stopOpacity="0"/>
      </radialGradient>
    </defs>

    <ellipse cx="50" cy={item.kind === 'cosmetic' ? 87 : 82} rx="37" ry="7" fill={paint('shadow')}/>
    {item.kind === 'cosmetic' && !isTrophy && <g transform={id === 'glasses' ? 'translate(-4 -5) scale(1.08)' : undefined}>
      <Cosmetic id={id} paint={uid}/>
    </g>}
    {id === 'boss-trophy-spark' && <g>
      <path d="M50 13 78 26v23c0 17-12 29-28 36-16-7-28-19-28-36V26Z" fill={paint('gold')} stroke="#9d6431" strokeWidth="2.2" strokeLinejoin="round"/>
      <path d="M50 20 71 30v19c0 13-9 22-21 28-12-6-21-15-21-28V30Z" fill={paint('red')} stroke="#8f3644" strokeWidth="1.6" strokeLinejoin="round"/>
      <path d="m50 31 4.2 9.4 10.2 1.2-7.6 6.8 2.1 10-8.9-5-8.9 5 2.1-10-7.6-6.8 10.2-1.2Z" fill="#fff3c4" stroke="#9d6431" strokeWidth="1.5" strokeLinejoin="round"/>
      <path d="M33 27 50 19l17 8" fill="none" stroke="#fff5ca" strokeWidth="1.8" strokeLinecap="round" opacity=".75"/>
    </g>}
    {id === 'boss-trophy-grand' && <g>
      <path d="M22 46c-7-4-10-12-8-21 7 2 13 7 15 15M78 46c7-4 10-12 8-21-7 2-13 7-15 15" fill={paint('gold')} stroke="#9d6431" strokeWidth="1.8" strokeLinejoin="round"/>
      <path d="M50 12 76 24l4 24-13 24-17 11-17-11-13-24 4-24Z" fill={paint('gold')} stroke="#9d6431" strokeWidth="2.2" strokeLinejoin="round"/>
      <path d="M50 20 69 29l3 18-10 18-12 8-12-8-10-18 3-18Z" fill={paint('teal')} stroke="#2a5a60" strokeWidth="1.7" strokeLinejoin="round"/>
      <path d="m50 28 5 11 12 1.5-9 8 2.4 11.5L50 54l-10.4 6L42 48.5l-9-8L45 39Z" fill="#fff3c4" stroke="#9d6431" strokeWidth="1.5" strokeLinejoin="round"/>
      <circle cx="50" cy="45" r="3.4" fill={paint('red')}/>
    </g>}

    {id === 'treat' && <g transform="translate(12 40) rotate(-17 37 15)">
      <path d={biscuit} transform="translate(0 -10)" fill="#a8673b" stroke="#925439" strokeWidth="2"/>
      <path d={biscuit} transform="translate(0 -15)" fill={paint('biscuit')} stroke="#a56a41" strokeWidth="1.7"/>
      <path d="M15 12q5-4 10 5q3 3 8 3h34q5-1 8-7q3-4 7-2" fill="none" stroke="#fff1bc" strokeWidth="2.1" strokeLinecap="round"/>
      <path d="M43 24h.01m9 2h.01m7-3h.01m4 5h.01m-26 0h.01m-17-1h.01m57-2h.01" stroke="#a66941" strokeWidth="2" strokeLinecap="round" opacity=".7"/>
    </g>}
    {id === 'kibble' && <g>
      <path d="M20 50Q17 62 12 70Q11 81 49 83Q84 82 88 72L79 50Z" fill={paint('teal')} stroke="#386b67" strokeWidth="1.8"/>
      <ellipse cx="50" cy="50" rx="31" ry="13" fill="#584139" stroke="#a5d1b4" strokeWidth="3"/>
      {kernels.map(([x, y, radius, angle]) => <ellipse key={x} cx={x} cy={y} rx={radius} ry="4"
        transform={`rotate(${angle} ${x} ${y})`} fill={paint('kibble')} stroke="#75422e" strokeWidth=".75"/>)}
      <path d="M19 54q31 18 62 0l6 17q-7 12-38 12Q18 82 13 72Z" fill={paint('teal')} stroke="#3b716d" strokeWidth="1.5"/>
      <path d="M21 57q29 14 57 0" fill="none" stroke="#c3e3c9" strokeWidth="2" strokeLinecap="round"/>
      <ellipse cx="50" cy="72" rx="9" ry="6.5" fill="#32797a" opacity=".76"/>
      <path d="M46 74q4-6 8 0q1 2-4 1q-5 1-4-1Zm0-4h.01m4-2h.01m4 2h.01" fill="#e1edcc" stroke="#e1edcc" strokeWidth="1.4" strokeLinecap="round"/>
    </g>}
    {id === 'bone' && <g>
      <path d="M21 53C15 50 9 54 11 61Q11 66 17 67C12 74 17 81 24 79Q31 77 30 71L57 54L50 42L26 58Q24 54 21 53Z" fill={paint('ivory')} stroke="#b37c5f" strokeWidth="1.8"/>
      <path d="M38 43Q38 31 52 27C57 18 71 16 79 22Q95 29 89 43Q88 52 77 56Q72 64 58 61C46 64 33 55 38 43Z" fill={paint('meat')} stroke="#994a4c" strokeWidth="2"/>
      <path d="M42 43Q45 33 55 31Q59 23 70 23Q82 22 87 33" fill="none" stroke="#ffc2a3" strokeWidth="2.5" strokeLinecap="round"/>
      <path d="M62 36q11-7 19 1m-28 9q13 4 24-2m-30 9q8 2 12 0" fill="none" stroke="#ffb5a0" strokeWidth="1.5" strokeLinecap="round" opacity=".75"/>
      <path d="m23 61 12-8m-19 6q0-4 5-2" fill="none" stroke="#fff9dc" strokeWidth="2.5" strokeLinecap="round"/>
    </g>}
    {id === 'steak' && <g>
      <path d="M11 53C10 38 22 32 37 29C53 24 77 25 87 35C98 45 93 66 77 73C64 81 52 76 41 71C29 68 14 72 11 53Z" fill="#a35a52" stroke="#8e4d45" strokeWidth="1.7"/>
      <path d="M11 49C10 35 22 28 37 25C53 20 77 21 87 31C98 41 91 59 76 66C63 74 51 70 41 65C29 62 14 68 11 49Z" fill={paint('ivory')} stroke="#b97761" strokeWidth="1.5"/>
      <path d="M16 48C15 37 25 31 40 29C55 25 76 26 83 34C91 41 87 55 74 61C63 68 53 64 43 60C32 55 20 63 16 48Z" fill={paint('meat')}/>
      <path d="M20 43q7-11 24-10m4 22q10 3 16 2q9-1 14-7M38 48q13-12 26-9q7 1 11-2m-8 9q-7-2-13 3" fill="none" stroke="#ffd0b5" strokeWidth="1.7" opacity=".81" strokeLinecap="round"/>
      <path d="M72 66q8-11 14-10q0 7-9 12q7-2 12 1q-5 6-16 3" fill="#679b7b" stroke="#4d765f" strokeWidth="1"/>
    </g>}
    {id === 'bath' && <g>
      <path d="m25 69-2 11q3 4 9 0l4-9m35-2 2 11q-3 4-9 0l-2-9" fill={paint('gold')} stroke="#a27252" strokeWidth="1.6"/>
      <path d="M17 51H82L77 66Q72 76 49 77Q26 77 22 66Z" fill={paint('teal')} stroke="#477c76" strokeWidth="1.8"/>
      <path d="M22 60q24 10 53 1" fill="none" stroke="#b7e0c8" strokeWidth="2" opacity=".82" strokeLinecap="round"/>
      <path d="M69 48V35q0-7 6-7q5 0 5 5" fill="none" stroke="#a47556" strokeWidth="5" strokeLinecap="round"/>
      <path d="M69 47V35q0-7 6-7q5 0 5 5" fill="none" stroke="#fbd394" strokeWidth="2.5" strokeLinecap="round"/>
      <path d="M16 51Q13 42 22 41Q24 33 33 36Q39 28 47 35Q55 31 60 39Q68 35 73 43Q84 41 84 51Q75 58 49 58Q27 58 16 51Z" fill={paint('foam')} stroke="#86b7ad" strokeWidth="1.6"/>
      <path d="M22 45q3-5 9-4m9-4q4-3 8 1m12 4q6-4 9 2" fill="none" stroke="#fffdf0" strokeWidth="2" strokeLinecap="round"/>
      <g fill={paint('foam')} stroke="#91bab3" strokeWidth="1.3">
        <circle cx="34" cy="24" r="5.8"/><circle cx="55" cy="19" r="7"/><circle cx="65" cy="29" r="3"/>
      </g>
      <path d="M31 23q1-2 3-2m18-3q1-3 4-3" fill="none" stroke="#fffdf0" strokeWidth="1.7" strokeLinecap="round"/>
    </g>}
  </svg>;
}
