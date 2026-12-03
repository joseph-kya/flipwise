import { useEffect, useState } from 'react';
import { SettingsSection } from '../settingsPages/settingsUi';
import { Group, Row, Select, type SelectOption } from '../ui';
import type { AiModel } from './connect';
import {
  availableModels,
  modelChain,
  nextReset,
  providerName,
  usage,
  type Usage,
} from './providers';
import { shortAutoLabel, shortModelName } from './shortLabels';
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

  const activeUsage = Object.entries(counts).filter(
    ([id, count]) => id === 'all' || count.count || count.out,
  );
  const hasAnyUsage = Object.values(counts).some(
    (count) => count.count || count.out,
  );

  return (
    <>
      <SettingsSection
        title="Models"
        footer={`Using ${providerName(provider)}. Automatic picks the recommended default for each task.`}
      >
        <Group overflowVisible ariaLabel="Models">
          {status && (
            <Row title={<span role="status">{status}</span>} />
          )}
          {(Object.keys(features) as Feature[]).map((feature) => {
            const choices = modelChain(provider, feature, models);
            if (!choices.length) return null;
            const selected = choices.some(
              (m) => m.id === settings.models[feature],
            )
              ? (settings.models[feature] ?? '')
              : '';
            const options: SelectOption<string>[] = [
              {
                value: '',
                label: `Automatic (${choices[0].name})`,
                shortLabel: shortAutoLabel(choices[0].name),
              },
              ...choices.map((model) => ({
                value: model.id,
                label: model.name,
                shortLabel: shortModelName(model.name),
              })),
            ];
            return (
              <Row
                key={feature}
                title={features[feature]}
                trailing={
                  <Select
                    ariaLabel={features[feature]}
                    options={options}
                    value={selected}
                    onChange={(value) => {
                      void save({
                        models: {
                          ...settings.models,
                          [feature]: value,
                        },
                      });
                    }}
                  />
                }
              />
            );
          })}
        </Group>
      </SettingsSection>

      <SettingsSection
        title="Today’s usage"
        footer={`Local estimates count requests from this device. Resets at ${nextReset(provider).toLocaleString()}.`}
      >
        <Group ariaLabel="Today’s usage">
          {hasAnyUsage ? (
            activeUsage.map(([id, count]) => (
              <Row
                key={id}
                title={
                  id === 'all'
                    ? 'OpenRouter shared usage'
                    : (models.find((m) => m.id === id)?.name ?? id)
                }
                subtitle={count.out ? 'Out for today' : undefined}
                value={`${count.count} ${count.count === 1 ? 'request' : 'requests'}`}
              />
            ))
          ) : (
            <Row title="No requests here today" value="0" />
          )}
        </Group>
      </SettingsSection>
    </>
  );
}
