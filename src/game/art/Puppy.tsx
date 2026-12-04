import { useId } from 'react';
import type { CosmeticSlot, PuppyBreed, PuppyMood } from '../catalog';
import { Cosmetic, CosmeticPaint } from './Cosmetic';
import './game-art.css';

export interface PuppyProps {
  breed: PuppyBreed;
  mood: PuppyMood;
  stinky?: boolean;
  cosmetics?: Partial<Record<CosmeticSlot, string>>;
  action?: 'idle' | 'eating' | 'happy' | 'sleeping';
  size?: number;
  className?: string;
  title?: string;
}

const coats = {
  golden: {
    light: '#ffe6ad', mid: '#edb76e', dark: '#bf773f', line: '#925632',
    earLight: '#e9ac67', earDark: '#a55935', muzzle: '#fff0cc', muzzleShade: '#e7aa72',
  },
  cocoa: {
    light: '#c99473', mid: '#a36a50', dark: '#704333', line: '#57342e',
    earLight: '#9e664f', earDark: '#522f2a', muzzle: '#ebba98', muzzleShade: '#a86c53',
  },
  spotty: {
    light: '#fffaf1', mid: '#f0e2d9', dark: '#b9a2a3', line: '#796667',
    earLight: '#716474', earDark: '#383442', muzzle: '#fff9ee', muzzleShade: '#dbc3bd',
  },
};

const torsos = {
  full: 'M124 147C146 125 177 112 210 112C248 112 269 131 267 156C265 181 246 194 213 193L133 192C110 191 105 170 124 147Z',
  thin: 'M126 150C155 133 182 140 210 126C238 116 260 127 262 152C264 178 242 187 215 185L136 189C111 189 108 163 126 150Z',
  starving: 'M129 154C154 142 184 151 211 132C235 119 257 128 258 151C260 173 240 180 214 179L139 188C115 190 109 168 129 154Z',
};

export function Puppy({
  breed, mood, stinky = false, cosmetics, action = 'idle', size = 320, className, title,
}: PuppyProps) {
  const id = `pup${useId()}`;
  const paint = (name: string) => `url(#${id}-${name})`;
  const coat = coats[breed];
  const lean = mood === 'thin' || mood === 'starving';
  const sad = mood === 'hungry' || lean;
  const sleeping = action === 'sleeping';
  const eating = action === 'eating';
  const cheerful = action === 'happy' || (mood === 'happy' && !sleeping);
  const body = torsos[lean ? mood : 'full'];
  const farEar = breed === 'cocoa'
    ? 'M73 80C48 70 31 88 27 115C24 137 30 157 45 158C61 159 56 136 66 121L83 97Z'
    : 'M73 83C51 72 35 89 29 111C25 127 32 138 43 138C55 138 56 123 67 114L83 97Z';
  const nearEar = breed === 'cocoa'
    ? 'M127 76C153 75 171 99 172 123C175 152 160 170 145 165C131 161 141 140 134 125C130 113 114 92 127 76Z'
    : breed === 'spotty'
      ? 'M127 76C148 75 165 91 169 111C173 130 163 149 151 148C136 146 141 129 133 117C124 103 116 85 127 76Z'
      : 'M127 75C149 76 164 94 165 112C168 124 164 135 155 140L153 145L149 140C139 140 143 123 134 115C123 105 116 84 127 75Z';
  const neck = cosmetics?.neck;
  const head = cosmetics?.head;

  return <svg
    className={['pup-art', className].filter(Boolean).join(' ')}
    data-breed={breed} data-mood={mood} data-action={action} data-sad={sad}
    viewBox="0 0 320 218" width={size} height={size * 218 / 320}
    role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-labelledby={title ? `${id}-title` : undefined}
  >
    {title && <title id={`${id}-title`}>{title}</title>}
    <defs>
      <radialGradient id={`${id}-fur`} cx=".32" cy=".21" r=".83" gradientTransform="translate(-.025 0) scale(1.09 1)">
        <stop stopColor={coat.light}/><stop offset=".58" stopColor={coat.mid}/><stop offset="1" stopColor={coat.dark}/>
      </radialGradient>
      <linearGradient id={`${id}-ear`} x2=".44" y2="1">
        <stop stopColor={coat.earLight}/><stop offset="1" stopColor={coat.earDark}/>
      </linearGradient>
      <linearGradient id={`${id}-muzzle`} x2=".3" y2="1">
        <stop stopColor={coat.muzzle}/><stop offset=".66" stopColor={coat.muzzle}/><stop offset="1" stopColor={coat.muzzleShade}/>
      </linearGradient>
      <linearGradient id={`${id}-eye`} x2="0" y2="1">
        <stop offset=".36" stopColor="#2e202a"/><stop offset="1" stopColor={cheerful ? '#aa6842' : '#69463e'}/>
      </linearGradient>
      <linearGradient id={`${id}-nose`} x2=".2" y2="1">
        <stop stopColor="#79545c"/><stop offset=".55" stopColor="#4a3039"/><stop offset="1" stopColor="#32222c"/>
      </linearGradient>
      <radialGradient id={`${id}-shadow`}>
        <stop stopColor="#5c3332" stopOpacity=".34"/><stop offset="1" stopColor="#5c3332" stopOpacity="0"/>
      </radialGradient>
      <radialGradient id={`${id}-blush`}>
        <stop stopColor="#f08e81" stopOpacity=".65"/><stop offset="1" stopColor="#f08e81" stopOpacity="0"/>
      </radialGradient>
      <clipPath id={`${id}-torso-clip`}><path d={body}/></clipPath>
      <CosmeticPaint id={id}/>
    </defs>

    <ellipse cx="153" cy="197" rx="139" ry="16" fill={paint('shadow')}/>
    <ellipse cx="147" cy="196" rx="94" ry="7" fill={paint('shadow')}/>
    <g stroke={coat.line} strokeWidth="1.7" strokeLinejoin="round">
      <g className="pup-tail">
        <path d="M239 157C257 157 269 153 276 140C284 125 280 111 290 108C300 105 306 119 302 133C300 158 281 177 254 178Z" fill={paint('ear')}/>
        {breed === 'spotty' && <path d="M275 142C283 128 281 112 290 109C300 106 305 120 301 133L298 143C288 145 284 138 275 142Z" fill={coat.light} stroke="none"/>}
        <path d="M264 167Q295 150 296 122" fill="none" stroke={coat.light} opacity=".35" strokeLinecap="round"/>
      </g>
      <path d="M209 162Q237 156 252 174Q262 177 266 185Q269 198 248 199L209 197Z" fill={paint('ear')}/>
      <g className="pup-body">
        <path d={body} fill={paint('fur')}/>
        <g clipPath={paint('torso-clip')} stroke="none">
          {breed === 'spotty' && <g fill={paint('ear')}>
            <path d="M158 119Q164 143 183 144Q195 144 202 127Q206 121 213 114L194 102Z"/>
            <path d="M221 148C223 135 239 134 250 140C265 144 271 154 265 163C260 174 244 175 232 169C220 167 215 159 221 148Z"/>
            <ellipse cx="209" cy="158" rx="5" ry="6" transform="rotate(26 209 158)"/>
            <circle cx="181" cy="177" r="3.2"/>
          </g>}
          <path d="M123 186Q180 166 221 184Q246 186 267 168L257 199H120Z" fill={coat.dark} opacity=".25"/>
        </g>
        <path d={lean ? 'M150 154Q172 144 195 144M218 134Q238 128 251 140' : 'M145 139Q172 120 204 120M222 120Q245 122 254 135'} fill="none" stroke={coat.light} strokeLinecap="round" strokeWidth="2.5" opacity=".6"/>
        {lean && <path d="M174 151q11 6 8 19m2-21q11 5 8 18m2-21q11 5 8 17" fill="none" stroke={coat.line} strokeWidth={mood === 'starving' ? 2 : 1.5} opacity={mood === 'starving' ? .69 : .48} strokeLinecap="round"/>}
      </g>
      <g className="pup-paws">
        <path d="M112 166C105 169 88 171 80 178C73 183 76 192 86 194L119 194C131 190 135 178 127 171Z" fill={paint('muzzle')}/>
        <path d="M229 155C216 153 205 163 202 174C192 178 186 182 189 189C193 201 219 199 233 195Q248 190 247 170" fill={paint('fur')} strokeLinecap="round"/>
        <path d="M193 184q5 1 5 8m2-11q6 2 7 9M84 182q4 1 4 7m3-11q5 1 5 8" fill="none" strokeLinecap="round" opacity=".52"/>
        <path d="M150 157Q150 173 165 180C177 186 180 195 174 199C168 204 144 205 130 202Q113 200 112 188L114 164" fill={paint('fur')} strokeLinecap="round"/>
        <path d="M145 192q6 0 8 8m2-11q7 1 8 8" fill="none" strokeLinecap="round" opacity=".55"/>
        <path d="M120 189q4-6 10-7m66 5 5-4" fill="none" stroke={coat.light} strokeWidth="2.8" opacity=".55" strokeLinecap="round"/>
      </g>
    </g>

    <g className="pup-head">
      <g transform={sad ? `translate(0 ${mood === 'starving' ? 9 : 5}) rotate(-4 100 149)` : sleeping ? 'translate(-4 12) rotate(-7 100 149)' : undefined}>
        <g transform={neck === 'bowtie' ? 'translate(94 127) scale(.73 .72)' : 'translate(63 131) scale(1.02 .69)'}>
          {(neck === 'bandana-red' || neck === 'collar-gold' || neck === 'bowtie') && <Cosmetic id={neck} paint={id}/>}
        </g>
        <g transform={sad ? 'rotate(-10 68 90)' : undefined}>
            <g className="pup-ear-far">
            <g transform={sad ? 'rotate(-9 67 88)' : undefined}>
              <path d={farEar} fill={paint('ear')} stroke={coat.line} strokeWidth="1.7"/>
              <path d="M56 88Q37 99 35 121" fill="none" stroke={coat.light} opacity=".37" strokeWidth="2.3" strokeLinecap="round"/>
            </g>
          </g>
        </g>
        <path d="M49 103C52 85 68 74 83 70Q88 63 97 64L95 69Q103 65 108 67L104 71C126 70 147 84 154 107C163 130 148 154 133 160C119 172 75 175 54 156C39 145 38 122 49 103Z" fill={paint('fur')} stroke={coat.line} strokeWidth="1.8" strokeLinejoin="round"/>
        {breed === 'spotty' && <path d="M119 74C139 79 151 92 155 111C153 127 137 136 123 132C112 130 103 119 104 107C104 93 111 83 119 74Z" fill={paint('ear')}/>}
        <path d="M58 97Q69 83 86 79" fill="none" stroke={coat.light} opacity=".64" strokeWidth="3" strokeLinecap="round"/>
        <g transform={sad ? 'rotate(11 136 81)' : undefined}>
            <g className="pup-ear-near">
            <g transform={sad ? 'rotate(11 136 83)' : undefined}>
              <path d={nearEar} fill={paint('ear')} stroke={coat.line} strokeWidth="1.8" strokeLinejoin="round"/>
              <path d="M139 84Q156 97 159 116" stroke={coat.light} opacity=".37" strokeWidth="2.8" fill="none" strokeLinecap="round"/>
              <path d="M139 105Q148 121 148 131" stroke={coat.line} opacity=".42" strokeWidth="1.8" fill="none" strokeLinecap="round"/>
            </g>
          </g>
        </g>
        {head === 'party-hat' && <g transform="translate(60 12) rotate(-9 44 66) scale(.89 .87)"><Cosmetic id={head} paint={id}/></g>}
        {head === 'grad-cap' && <g transform="translate(45 27) rotate(-7 54 48) scale(1.04 .88)"><Cosmetic id={head} paint={id}/></g>}

        <ellipse cx="53" cy="137" rx="13" ry="10" fill={paint('blush')}/>
        <ellipse cx="124" cy="139" rx="17" ry="11" fill={paint('blush')}/>
        <path d="M53 146C48 136 55 124 69 122Q77 121 87 126C105 120 120 128 122 140Q126 153 111 161Q98 168 78 165C65 164 56 158 53 146Z" fill={paint('muzzle')}/>
        <g className="pup-mouth">
          {eating || cheerful ? <>
            <path d="M71 145Q82 150 95 144Q94 160 84 161Q76 161 71 145Z" fill="#57323c"/>
            <path d="M78 157Q82 151 91 155Q88 164 81 160Z" fill="#ee887f"/>
          </> : <path d={sad && !sleeping ? 'M71 151q5-6 10-5q6-1 12 4' : 'M68 145q6 8 13 1q8 6 14-2'} fill="none" stroke="#755052" strokeWidth="1.8" strokeLinecap="round"/>}
        </g>
        <g className="pup-eyes">
          {sleeping ? <path d="M54 114q6 7 13 0m30 1q8 9 18 0" fill="none" stroke="#49323b" strokeWidth="3" strokeLinecap="round"/> : <>
            <path d={sad ? 'M54 105q6 1 13-6m31 0q7 6 15 6' : 'M55 103q5-4 11-2m33 0q8-5 15 1'} fill="none" stroke={breed === 'spotty' ? '#9a7f7e' : coat.line} strokeWidth="2.5" strokeLinecap="round"/>
            <g className="pup-eye pup-eye-far">
              <ellipse cx="62" cy="116" rx="7.5" ry={cheerful ? 10.1 : 8.6} fill={paint('eye')}/>
              <ellipse cx="60" cy="112.5" rx="2.4" ry="2.9" fill="#fff9ee"/>
              <circle cx="65" cy="120" r="1.1" fill="#fff3db" opacity=".76"/>
            </g>
            <g className="pup-eye pup-eye-near">
              <ellipse cx="106" cy="116.5" rx="9" ry={cheerful ? 11.6 : 9.5} fill={paint('eye')}/>
              <ellipse cx="103.5" cy="112.2" rx="2.8" ry="3.3" fill="#fff9ee"/>
              <circle cx="110" cy="121" r="1.25" fill="#fff3db" opacity=".76"/>
            </g>
          </>}
        </g>
        <g className="pup-nose">
          <path d="M67 130Q67 125 79 125Q92 124 94 129Q94 136 84 141Q80 143 76 139Q68 135 67 130Z" fill={paint('nose')}/>
          <path d="M73 129Q78 127 84 128" fill="none" stroke="#d7aeb1" strokeWidth="2" opacity=".68" strokeLinecap="round"/>
          <path d="m81 140 0 6" stroke="#755052" strokeWidth="1.7" strokeLinecap="round"/>
          <path d="M59 139h.01m5-2h.01m-2 7h.01m38-7h.01m6 2h.01m-4 4h.01" stroke={coat.line} opacity=".53" strokeWidth="1.9" strokeLinecap="round"/>
        </g>
        {cosmetics?.face === 'glasses' && <g transform="translate(34 66)"><Cosmetic id="glasses" paint={id}/></g>}
      </g>
    </g>

    {mood === 'hungry' && !sleeping && <g className="pup-rumble" fill="none" stroke="#8e5745" strokeWidth="2.1" strokeLinecap="round">
      <path d="M185 104q8-8 16-2m-13-6q6-6 12-4m-9 2 2-6"/>
    </g>}
    {stinky && <g>
      <g fill="none" stroke="#768842" strokeWidth="3" strokeLinecap="round">
        <path className="pup-stink" d="M187 85c-14-12 12-16 0-28s4-16 6-20"/>
        <path className="pup-stink pup-stink-later" d="M209 96c-14-12 12-16 0-28s4-16 6-20"/>
        <path className="pup-stink" d="M230 88c-9-9 8-11 0-20s1-12 4-15" opacity=".57"/>
      </g>
      <g className="pup-fly"><Fly x={171} y={51}/></g>
      <g className="pup-fly pup-fly-other"><Fly x={250} y={56}/></g>
    </g>}
  </svg>;
}

function Fly({ x, y }: { x: number; y: number }) {
  return <g transform={`translate(${x} ${y}) rotate(-19)`}>
    <ellipse cx="-3.6" cy="-2.5" rx="4.3" ry="2.3" transform="rotate(35 -3.6 -2.5)" fill="#f3f5d6" stroke="#7f875b" strokeWidth=".7"/>
    <ellipse cx="4" cy="-3" rx="4.5" ry="2.4" transform="rotate(-32 4 -3)" fill="#f3f5d6" stroke="#7f875b" strokeWidth=".7"/>
    <ellipse cy="1" rx="2.8" ry="3.6" fill="#564346"/>
    <circle cx=".5" cy="-1.5" r=".9" fill="#dfce95"/>
  </g>;
}
