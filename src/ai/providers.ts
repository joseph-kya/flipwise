import { geminiModels, type AiModel } from './connect';
import {
  getAiSettings,
  getKey,
  readLocal,
  writeLocal,
  type Provider,
  type Feature,
} from './storage';
export const zone = (provider: Provider) =>
  provider === 'gemini' ? 'America/Los_Angeles' : 'UTC';
export function usageDay(provider: Provider, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone(provider),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
export function nextReset(provider: Provider, at = new Date()): Date {
  const day = usageDay(provider, at);
  let low = +at,
    high = low + 27 * 3600000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (usageDay(provider, new Date(middle)) === day) low = middle;
    else high = middle;
  }
  return new Date(high);
}
export interface Usage {
  day: string;
  count: number;
  blockedUntil?: number;
  out?: boolean;
}
export async function usage(provider: Provider, model: string): Promise<Usage> {
  const item = await readLocal<Usage>(`usage:${provider}:${model}`);
  return item?.day === usageDay(provider)
    ? item
    : { day: usageDay(provider), count: 0 };
}
let usageQueue: Promise<unknown> = Promise.resolve();
export function updateUsage(
  provider: Provider,
  model: string,
  patch: Partial<Usage> = {},
  increment = false,
): Promise<void> {
  const operation = usageQueue.then(async () => {
    const current = await usage(provider, model);
    await writeLocal(`usage:${provider}:${model}`, {
      ...current,
      ...patch,
      count: current.count + (increment ? 1 : 0),
    });
  });
  usageQueue = operation.catch(() => {});
  return operation;
}
export async function availableModels(
  provider: Provider,
  key: string,
): Promise<AiModel[]> {
  if (provider === 'gemini') return geminiModels(key);
  const response = await fetch('https://openrouter.ai/api/v1/models', {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error('Could not load OpenRouter models.');
  const data = await response.json();
  return (data.data ?? [])
    .filter(
      (m: any) =>
        (m.id?.endsWith(':free') ||
          (Number(m.pricing?.prompt) === 0 &&
            Number(m.pricing?.completion) === 0)) &&
        !/lyria|liquid\/|scaledown\//.test(m.id) &&
        (!m.architecture?.output_modalities ||
          m.architecture.output_modalities.includes('text')),
    )
    .map((m: any) => ({
      id: m.id,
      name: m.name ?? m.id,
      structured:
        m.supported_parameters?.some((p: string) =>
          ['response_format', 'structured_outputs'].includes(p),
        ) ?? false,
    }));
}
const preferences: Record<Provider, Record<Feature, string[]>> = {
  gemini: {
    chat: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    quiz: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    test: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  },
  openrouter: {
    chat: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-31b-it:free',
    ],
    quiz: ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free'],
    test: ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free'],
  },
};
export function modelChain(
  provider: Provider,
  feature: Feature,
  models: AiModel[],
  selected?: string,
): AiModel[] {
  const eligible = models.filter((m) => feature === 'chat' || m.structured);
  const ids = [selected, ...preferences[provider][feature]].filter(Boolean);
  return [...eligible].sort((a, b) => {
    const rank = (id: string) => {
      const i = ids.indexOf(id);
      return i < 0 ? 999 : i;
    };
    return rank(a.id) - rank(b.id);
  });
}
export class AiUnavailable extends Error {
  constructor(
    public reset: Date,
    message = 'Out for today',
  ) {
    super(`${message}. Try again at ${reset.toLocaleString()}.`);
    this.name = 'AiUnavailable';
  }
}
const geminiEstimates: Record<string, number> = {
  'gemini-4-hydrogen': 20,
  'gemini-3.8-flash': 20,
  'gemini-3.5-flash-lite': 500,
  'gemini-3.1-flash-lite': 500,
  // Unofficial single-source figure (docs/ai-research.md §2.3).
  'gemini-embedding-2': 1000,
};
export function estimatedRemaining(
  provider: Provider,
  model: string,
  count: number,
) {
  const cap = provider === 'openrouter' ? 50 : geminiEstimates[model];
  return cap === undefined ? undefined : Math.max(0, cap - count);
}

export async function recordRateLimit(
  provider: Provider,
  model: string,
  response: Response,
): Promise<number> {
  let body = '';
  try {
    body = JSON.stringify(await response.json());
  } catch {}
  const retry = response.headers.get('Retry-After');
  const seconds = retry ? Number(retry) : NaN;
  const headerTime = retry
    ? Number.isFinite(seconds)
      ? Date.now() + Math.max(1, seconds) * 1000
      : Date.parse(retry)
    : NaN;
  const retryDelay = /"retryDelay":"([0-9.]+)s"/.exec(body);
  const perMinute = /per.?minute|\brpm\b/i.test(body);
  const daily = /per.?day|daily|\brpd\b|GenerateRequestsPerDay/i.test(body);
  const until = Number.isFinite(headerTime)
    ? headerTime
    : retryDelay || perMinute
      ? Date.now() + Math.max(1, retryDelay ? Number(retryDelay[1]) : 60) * 1000
      : NaN;
  const out = daily || !Number.isFinite(until);
  await updateUsage(
    provider,
    model,
    out ? { out: true } : { blockedUntil: until },
  );
  if (provider === 'openrouter' && daily)
    await updateUsage(provider, 'all', { out: true });
  return out ? +nextReset(provider) : until;
}

export interface AiReply {
  text: string;
  provider: Provider;
  model: string;
  used: number;
  remaining?: number;
}
export async function generate(
  feature: Feature,
  prompt: string,
  schema?: Record<string, unknown>,
): Promise<AiReply> {
  const settings = await getAiSettings();
  const key = await getKey(settings.provider);
  if (!settings.enabled || !key)
    throw new Error('Turn on AI power-up and connect a provider in Settings.');
  const provider = settings.provider;
  let models: AiModel[];
  try {
    models = await availableModels(provider, key);
    await writeLocal(`models:${provider}`, models);
  } catch {
    throw new Error('Could not load available models. Check your connection.');
  }
  const chain = modelChain(provider, feature, models, settings.models[feature]);
  let earliest = nextReset(provider);
  let hadError = false;
  for (const model of chain.slice(0, 3)) {
    const current = await usage(provider, model.id);
    const shared =
      provider === 'openrouter' ? await usage(provider, 'all') : undefined;
    if (shared?.out) throw new AiUnavailable(nextReset(provider));
    if (current.out) continue;
    if (current.blockedUntil && current.blockedUntil > Date.now()) {
      earliest = new Date(Math.min(+earliest, current.blockedUntil));
      continue;
    }
    await updateUsage(provider, model.id, {}, true);
    if (provider === 'openrouter') await updateUsage(provider, 'all', {}, true);
    try {
      const response =
        provider === 'gemini'
          ? await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:generateContent`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': key,
                },
                body: JSON.stringify({
                  contents: [{ role: 'user', parts: [{ text: prompt }] }],
                  generationConfig: {
                    maxOutputTokens: 4096,
                    ...(schema
                      ? {
                          responseMimeType: 'application/json',
                          responseSchema: schema,
                        }
                      : {}),
                  },
                }),
              },
            )
          : await fetch('https://openrouter.ai/api/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${key}`,
              },
              body: JSON.stringify({
                model: model.id,
                messages: [{ role: 'user', content: prompt }],
                max_tokens: 4096,
                ...(schema && model.structured
                  ? {
                      response_format: {
                        type: 'json_schema',
                        json_schema: { name: 'flipwise', strict: true, schema },
                      },
                    }
                  : {}),
              }),
            });
      if (response.status === 429) {
        const until = await recordRateLimit(provider, model.id, response);
        earliest = new Date(Math.min(+earliest, until));
        continue;
      }
      if (!response.ok) {
        hadError = true;
        continue;
      }
      const data = await response.json();
      const text =
        provider === 'gemini'
          ? data.candidates?.[0]?.content?.parts
              ?.map((p: any) => p.text ?? '')
              .join('')
          : data.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) {
        hadError = true;
        continue;
      }
      const used = (
        await usage(provider, provider === 'openrouter' ? 'all' : model.id)
      ).count;
      return {
        text,
        provider,
        model: model.id,
        used,
        remaining: estimatedRemaining(provider, model.id, used),
      };
    } catch {
      hadError = true;
    }
  }
  if (hadError)
    throw new Error('AI could not respond. Your offline study still works.');
  if (!chain.length)
    throw new Error('No compatible text models are available to this key.');
  throw new AiUnavailable(
    earliest,
    +earliest < +nextReset(provider)
      ? 'Temporarily rate limited'
      : 'Out for today',
  );
}
