export type CosmeticId =
  | 'bandana-red'
  | 'collar-gold'
  | 'bowtie'
  | 'party-hat'
  | 'grad-cap'
  | 'glasses'
  | 'boss-ribbon'
  | 'boss-crown';

export function Cosmetic({ id, paint }: { id: string; paint: string }) {
  const gradient = (name: string) => `url(#${paint}-${name})`;
  switch (id) {
    case 'bandana-red':
      return <g>
        <path d="M12 30Q48 46 86 26L84 47Q67 70 50 86Q43 89 37 83L15 51Z" fill={gradient('red')} stroke="#963f46" strokeWidth="2"/>
        <path d="M14 33Q50 53 84 30L83 38Q48 60 17 42Z" fill="#ffb5a3" opacity=".8"/>
        <path d="M20 50Q33 74 44 80Q49 81 72 56" fill="none" stroke="#ffd0b6" strokeWidth="1.5" strokeDasharray="2 3"/>
        <path d="m49 58 2.5 4.5 5 .8-3.5 3.6.5 5-4.5-2.3-4.5 2.3.8-5-3.7-3.6 5-.8Z" fill="#ffdbac"/>
      </g>;
    case 'collar-gold':
      return <g>
        <path d="M10 31Q49 49 89 29L87 48Q48 72 12 49Z" fill="#754150" stroke="#542f38" strokeWidth="2"/>
        <path d="M13 34Q48 52 85 33M15 46Q49 65 84 45" stroke="#e69f83" strokeWidth="1.7" fill="none"/>
        <path d="M44 55a6 6 0 1 1 12 0v12H44Z" fill={gradient('gold')} stroke="#a46d38" strokeWidth="1.5"/>
        <circle cx="50" cy="73" r="13" fill={gradient('gold')} stroke="#ab743a" strokeWidth="2"/>
        <circle cx="50" cy="73" r="9.5" fill="none" stroke="#fff1ba" opacity=".8"/>
        <path d="M45 75q5-7 10 0q1 4-5 2q-6 2-5-2Z" fill="#9d6437"/>
        <path d="M44 71h.01m4-3h.01m4 0h.01m4 3h.01" stroke="#9d6437" strokeWidth="2.6" strokeLinecap="round"/>
      </g>;
    case 'bowtie':
      return <g>
        <path d="M48 46Q27 29 15 34Q8 38 11 56Q12 71 21 70Q31 69 48 59Q63 70 78 71Q88 71 88 53Q88 35 81 33Q71 29 48 46Z" fill={gradient('teal')} stroke="#24545b" strokeWidth="2"/>
        <path d="M17 41Q27 45 39 48M17 62Q27 61 39 55M78 40Q68 45 57 48M80 63Q70 61 58 55" stroke="#a1dfcc" strokeWidth="1.8" opacity=".64" fill="none" strokeLinecap="round"/>
        <rect x="41" y="42" width="17" height="22" rx="5" fill={gradient('teal')} stroke="#24545b" strokeWidth="2"/>
        <path d="M45 46v13" stroke="#bce6cf" strokeWidth="1.7" opacity=".64" strokeLinecap="round"/>
      </g>;
    case 'party-hat':
      return <g>
        <path d="M23 76 48 14Q50 10 53 15L78 75Q69 83 50 84Q33 84 23 76Z" fill={gradient('teal')} stroke="#2d686c" strokeWidth="2"/>
        <path d="M31 57Q52 55 65 46L70 56Q52 67 27 68ZM42 29Q49 28 57 25L61 35Q50 40 38 40Z" fill="#ffe4a3"/>
        <path d="m30 74 19-55" stroke="#d7f0cc" strokeWidth="2.5" opacity=".65" strokeLinecap="round"/>
        <path d="M23 76Q44 88 78 75" stroke="#ef9b76" strokeWidth="5" fill="none" strokeLinecap="round"/>
        <circle cx="50" cy="12" r="8" fill={gradient('red')} stroke="#af5653" strokeWidth="1.5"/>
        <circle cx="47" cy="9" r="2" fill="#ffe1aa"/>
      </g>;
    case 'grad-cap':
      return <g>
        <path d="M24 49H75L73 68Q49 82 25 68Z" fill={gradient('ink')} stroke="#2d2438" strokeWidth="2"/>
        <path d="M49 27 93 47V51L50 69 7 51V47Z" fill="#262036" stroke="#2d2438" strokeWidth="2" strokeLinejoin="round"/>
        <path d="M49 26 93 47 50 65 7 47Z" fill={gradient('ink')} stroke="#352a46" strokeWidth="2" strokeLinejoin="round"/>
        <path d="m11 47 38-18" fill="none" stroke="#b7a5be" strokeWidth="1.3" opacity=".7"/>
        <path d="M52 45 82 53V70" fill="none" stroke="#ffca69" strokeWidth="2.5" strokeLinecap="round"/>
        <path d="M81 67q-4 3-4 13l8 1q1-10-2-14Z" fill={gradient('gold')} stroke="#a46d38" strokeWidth="1"/>
        <ellipse cx="50" cy="45" rx="4" ry="2.4" fill="#ffd47f"/>
      </g>;
    case 'glasses':
      return <g>
        <path d="M9 46 20 43M80 44l12 2M42 49q8-7 16 0" fill="none" stroke="#553641" strokeWidth="4" strokeLinecap="round"/>
        <g fill="#e1fff5" fillOpacity=".19" stroke="#553641" strokeWidth="3.5">
          <circle cx="28" cy="50" r="15"/>
          <circle cx="72" cy="50" r="15"/>
        </g>
        <path d="M18 45q3-6 9-6m35 6q3-6 9-6" fill="none" stroke="#fff5da" strokeWidth="2" opacity=".85" strokeLinecap="round"/>
      </g>;
    case 'boss-ribbon':
      return <g>
        <path d="M12 31Q49 48 87 29L85 45Q49 66 14 47Z" fill={gradient('red')} stroke="#8f3644" strokeWidth="2"/>
        <path d="M15 35Q49 51 84 33" fill="none" stroke="#ffd2b8" strokeWidth="1.6" opacity=".75"/>
        <path d="M40 58 32 86l11-5 6 7 2-25Zm20 0 8 28-11-5-6 7-2-25Z" fill={gradient('red')} stroke="#8f3644" strokeWidth="1.8" strokeLinejoin="round"/>
        <circle cx="50" cy="59" r="13" fill={gradient('gold')} stroke="#a46d38" strokeWidth="2"/>
        <circle cx="50" cy="59" r="8.5" fill="none" stroke="#fff4c4" strokeWidth="1.4" opacity=".85"/>
        <path d="m50 52 2 4.3 4.6.6-3.4 3.2.8 4.6-4-2.2-4 2.2.8-4.6-3.4-3.2 4.6-.6Z" fill="#a85524"/>
      </g>;
    case 'boss-crown':
      return <g>
        <path d="M18 74 14 35l20 17L50 22l16 30 20-17-4 39Q65 82 50 82Q35 82 18 74Z" fill={gradient('gold')} stroke="#9d6431" strokeWidth="2.2" strokeLinejoin="round"/>
        <path d="M21 67Q50 76 79 67" fill="none" stroke="#fff3be" strokeWidth="2.2" strokeLinecap="round" opacity=".85"/>
        <circle cx="50" cy="20" r="4.8" fill="#ffdf8a" stroke="#9d6431" strokeWidth="1.6"/>
        <circle cx="14" cy="34" r="3.8" fill="#ffdf8a" stroke="#9d6431" strokeWidth="1.5"/>
        <circle cx="86" cy="34" r="3.8" fill="#ffdf8a" stroke="#9d6431" strokeWidth="1.5"/>
        <path d="m50 53 4.5 6.5-4.5 6.5-4.5-6.5Z" fill={gradient('red')} stroke="#8f3644" strokeWidth="1.4"/>
        <circle cx="33" cy="61" r="3.2" fill={gradient('teal')} stroke="#2a5a60" strokeWidth="1.3"/>
        <circle cx="67" cy="61" r="3.2" fill={gradient('teal')} stroke="#2a5a60" strokeWidth="1.3"/>
      </g>;
    default:
      return null;
  }
}

export function CosmeticPaint({ id }: { id: string }) {
  return <>
    <linearGradient id={`${id}-red`} x2=".3" y2="1" gradientUnits="objectBoundingBox">
      <stop stopColor="#ff9e7f"/><stop offset=".48" stopColor="#e96a61"/><stop offset="1" stopColor="#a24151"/>
    </linearGradient>
    <linearGradient id={`${id}-gold`} x2=".55" y2="1" gradientUnits="objectBoundingBox">
      <stop stopColor="#fff5ba"/><stop offset=".48" stopColor="#ffce76"/><stop offset="1" stopColor="#d38442"/>
    </linearGradient>
    <linearGradient id={`${id}-teal`} x2=".36" y2="1" gradientUnits="objectBoundingBox">
      <stop stopColor="#a0d8be"/><stop offset=".5" stopColor="#57a499"/><stop offset="1" stopColor="#306771"/>
    </linearGradient>
    <linearGradient id={`${id}-ink`} x2=".35" y2="1" gradientUnits="objectBoundingBox">
      <stop stopColor="#8e779f"/><stop offset=".58" stopColor="#574662"/><stop offset="1" stopColor="#382d49"/>
    </linearGradient>
  </>;
}
