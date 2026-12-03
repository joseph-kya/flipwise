import { useEffect, useState } from 'react';
import { Group } from '../ui';
import type { AiModel } from './connect';
import {
  availableModels,
  modelChain,
  nextReset,
  usage,
  type Usage,
} from './providers';
import { getKey, type AiSettings, type Feature, type Provider } from './storage';

const features: Record<Feature, string> = {
  chat: 'Chat',
  quiz: 'Quiz',
  test: 'Test me',
};

export function ModelSettings({
  settings,
  provider,
  save,
}: {
  settings: AiSettings;
  /** The provider requests go to (Automatic already resolved). */
  provider: Provider;
  save: (patch: Partial<AiSettings>) => Promise<void>;
}) {
  const [models, setModels] = useState<AiModel[]>([]);
  const [counts, setCounts] = useState<Record<string, Usage>>({});
  const [status, setStatus] = useState('Loading available models…');
  useEffect(() => {
    let active = true;
    void (async () => {
      const key = await getKey(provider);
      if (!key) return;
      const available = await availableModels(provider, key);
      const ids = available.map((m) => m.id);
      if (provider === 'openrouter') ids.unshift('all');
      const estimates = await Promise.all(
        ids.map(async (id) => [id, await usage(provider, id)] as const),
      );
      if (!active) return;
      setModels(available);
      setCounts(Object.fromEntries(estimates));
      setStatus(available.length ? '' : 'No compatible models are available.');
    })().catch(() => {
      if (active) setStatus('Could not load models. Check your connection.');
    });
    return () => {
      active = false;
    };
  }, [provider]);

  return (
    <>
      <Group>
        <div className="practice-content">
          <h2>Models</h2>
          {status && <p role="status">{status}</p>}
          {(Object.keys(features) as Feature[]).map((feature) => {
            const choices = modelChain(provider, feature, models);
            if (!choices.length) return null;
            return (
              <label key={feature}>
                {features[feature]}
                <select
                  value={
                    choices.some((m) => m.id === settings.models[feature])
                      ? settings.models[feature]
                      : ''
                  }
                  onChange={(event) => {
                    void save({
                      models: {
                        ...settings.models,
                        [feature]: event.target.value,
                      },
                    });
                  }}
                >
                  <option value="">Automatic ({choices[0].name})</option>
                  {choices.map((model) => (
                    <option value={model.id} key={model.id}>
                      {model.name}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      </Group>
      <Group>
        <div className="practice-content">
          <h2>Today's usage</h2>
          <p className="row-sub">
            Local estimates count requests from this device. Resets at{' '}
            {nextReset(provider).toLocaleString()}.
          </p>
          {Object.entries(counts)
            .filter(([id, count]) => id === 'all' || count.count || count.out)
            .map(([id, count]) => (
              <div key={id}>
                <strong>
                  {id === 'all'
                    ? 'OpenRouter shared usage'
                    : models.find((m) => m.id === id)?.name}
                </strong>
                <p>
                  {count.count} requests here
                  {count.out ? ' · Out for today' : ''}
                </p>
              </div>
            ))}
          {!Object.values(counts).some((count) => count.count || count.out) && (
            <p>No requests here today.</p>
          )}
        </div>
      </Group>
    </>
  );
}
