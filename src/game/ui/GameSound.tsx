import { Group, Row, Switch } from '../../ui';
import { useSoundOn } from '../sound';

export function GameSoundSetting() {
  const [on, setOn] = useSoundOn();
  return (
    <Group ariaLabel="Game preferences">
      <Row
        title="Puppy sounds"
        subtitle="Play sounds when you pet or care for your puppy."
        trailing={<Switch ariaLabel="Puppy sounds" checked={on} onChange={setOn} />}
      />
    </Group>
  );
}

export function GameSoundButton() {
  const [on, setOn] = useSoundOn();
  return (
    <button type="button" className="gm-hud-btn gm-hud-sound" aria-label="Puppy sounds" aria-pressed={on} onClick={() => setOn(!on)}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4V5Z" />
        {on ? <path d="M15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" /> : <path d="m15 9 6 6m0-6-6 6" />}
      </svg>
    </button>
  );
}
