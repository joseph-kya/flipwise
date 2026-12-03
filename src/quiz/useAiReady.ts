import { useEffect, useState } from 'react';
import { getAiSettings, getKey } from '../ai/storage';

export function useAiReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      const settings = await getAiSettings();
      const available =
        settings.enabled && Boolean(await getKey(settings.provider));
      if (active) setReady(available);
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return ready;
}
