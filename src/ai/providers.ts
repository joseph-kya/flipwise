import { geminiModels, type AiModel } from './connect';
import {
  getAiSettings,
  getKey,
  readLocal,
  resolveProvider,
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
/** Gemini lists every model that speaks generateContent, including speech, image and live ones. */
const notText =
  /embedding|aqa|tts|image|imagen|veo|lyria|live|native-audio|audio|robotics|computer-use|banana/i;
export const isTextModel = (id: string) => !notText.test(id);
export async function availableModels(
  provider: Provider,
  key: string,
): Promise<AiModel[]> {
  if (provider === 'gemini')
    return (await geminiModels(key)).filter((m) => isTextModel(m.id));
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

/** Model lists change rarely; listing them before every message cost a round trip per turn. */
const modelListTtl = 6 * 3600_000;
interface ModelCache {
  at: number;
  tail: string;
  models: AiModel[];
}
export async function cachedModels(
  provider: Provider,
  key: string,
): Promise<AiModel[]> {
  const tail = key.slice(-6);
  const cached = await readLocal<ModelCache | AiModel[]>(`models:${provider}`);
  const fresh =
    cached && !Array.isArray(cached) && cached.tail === tail
      ? cached
      : undefined;
  if (fresh && Date.now() - fresh.at < modelListTtl && fresh.models.length)
    return fresh.models.filter((m) => isTextModel(m.id));
  try {
    const models = await availableModels(provider, key);
    await writeLocal(`models:${provider}`, { at: Date.now(), tail, models });
    return models;
  } catch (error) {
    if (fresh?.models.length) return fresh.models;
    throw error;
  }
}

/**
 * Preferred defaults, best first (OpenRouter is the Automatic provider; Gemini the fallback). Chat wants a fast, capable Flash model (not the Lite tier, which
 * answered poorly, and not the slow reasoning tiers); grading one short answer is easy, so Test me
 * leads with the Lite tier for its speed and larger free quota. Unknown ids fall back to
 * `familyRank`, so a renamed or newer model still sorts sensibly.
 */
export const OPENROUTER_DEFAULT_MODEL = 'google/gemma-4-26b-a4b-it:free';
const preferences: Record<Provider, Record<Feature, string[]>> = {
  gemini: {
    chat: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-4-hydrogen'],
    quiz: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    test: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'],
  },
  // Gemma 4 26B-A4B: a mixture-of-experts model with ~4B active parameters, so it starts
  // answering fast, and it supports structured output for quiz and grading JSON.
  openrouter: {
    chat: [
      OPENROUTER_DEFAULT_MODEL,
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3.5-super-vl:free',
    ],
    quiz: [OPENROUTER_DEFAULT_MODEL, 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free'],
    test: [OPENROUTER_DEFAULT_MODEL, 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free'],
  },
};
/** Lower is better: Flash, then Flash-Lite, then everything else; newer versions first; previews last. */
export function familyRank(id: string, feature: Feature): number {
  const match = /gemini-(\d+(?:\.\d+)?)-(flash-lite|flash|pro)?/.exec(id);
  if (!match) return 900;
  const version = Number(match[1]);
  const tier =
    match[2] === 'flash'
      ? feature === 'test'
        ? 1
        : 0
      : match[2] === 'flash-lite'
        ? feature === 'test'
          ? 0
          : 1
        : 2;
  const unstable = /preview|exp|\d{2}-\d{2}/.test(id) ? 1 : 0;
  return 100 + tier * 100 + unstable * 50 - Math.min(version, 40);
}
export function modelChain(
  provider: Provider,
  feature: Feature,
  models: AiModel[],
  selected?: string,
): AiModel[] {
  const ids = [selected, ...preferences[provider][feature]].filter(Boolean);
  const rank = (model: AiModel) => {
    const i = ids.indexOf(model.id);
    if (i >= 0) return i;
    const base = provider === 'gemini' ? familyRank(model.id, feature) : 900;
    // Structured output keeps quiz and grading JSON reliable; others still work via lenient parsing.
    return base + (feature !== 'chat' && !model.structured ? 500 : 0);
  };
  return models
    .filter((m) => isTextModel(m.id))
    .map((model, order) => ({ model, order, rank: rank(model) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ model }) => model);
}
export type AiErrorKind = 'setup' | 'key' | 'network' | 'provider' | 'models';
/** A failure the student can act on: what happened and what to do, in one sentence. */
export class AiError extends Error {
  constructor(
    public kind: AiErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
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
export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}
export interface AiRequest {
  /** Instructions and reference material; sent as the provider's system message. */
  system?: string;
  /** Real multi-turn history, oldest first, ending with the user's message. */
  messages: ChatMessage[];
  schema?: Record<string, unknown>;
  maxTokens?: number;
}

export const providerName = (provider: Provider) =>
  provider === 'gemini' ? 'Gemini' : 'OpenRouter';

/** Plain-language message for any AI failure, for the place it happened. */
export function aiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof AiError || error instanceof AiUnavailable)
    return error.message;
  if (typeof navigator !== 'undefined' && navigator.onLine === false)
    return 'You are offline. Connect to the internet and try again.';
  return fallback;
}

/** Gemini's responseSchema takes an OpenAPI subset and rejects JSON Schema-only keys. */
export function geminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(geminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !['additionalProperties', '$schema', 'strict'].includes(key))
      .map(([key, value]) => [key, geminiSchema(value)]),
  );
}

/** JSON from a model reply, tolerating code fences or a sentence around it. */
export function parseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.search(/[[{]/);
    const end = Math.max(trimmed.lastIndexOf(']'), trimmed.lastIndexOf('}'));
    if (start < 0 || end <= start) throw new Error('No JSON in reply');
    return JSON.parse(trimmed.slice(start, end + 1));
  }
}

/**
 * Ask for the least reasoning the model allows: reasoning tokens arrive before the first visible
 * token, which is what made answers feel slow. Gemini 3+ takes a level; 2.5 Flash takes a budget.
 * Models that reject either are remembered and asked again without it.
 */
const noThinking = new Set<string>();
/** Listed models that answer 404 / "not available" for this key (e.g. paid-only): skipped this session. */
const unavailableModels = new Set<string>();
function thinkingConfig(model: string) {
  if (noThinking.has(model)) return undefined;
  const version = Number(/gemini-(\d+(?:\.\d+)?)/.exec(model)?.[1] ?? NaN);
  // Flash-Lite's lowest level is "minimal"; 3.8 Flash rejects "minimal", so the rest get "low"
  // (docs/ai-research.md §1).
  if (version >= 3) return { thinkingLevel: /flash-lite/.test(model) ? 'minimal' : 'low' };
  if (version >= 2.5 && /flash/.test(model)) return { thinkingBudget: 0 };
  return undefined;
}

function requestBody(
  provider: Provider,
  model: AiModel,
  request: AiRequest,
  stream: boolean,
) {
  const maxTokens = request.maxTokens ?? 4096;
  if (provider === 'gemini') {
    const thinking = thinkingConfig(model.id);
    return {
      ...(request.system
        ? { systemInstruction: { parts: [{ text: request.system }] } }
        : {}),
      contents: request.messages.map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.text }],
      })),
      generationConfig: {
        maxOutputTokens: maxTokens,
        ...(thinking ? { thinkingConfig: thinking } : {}),
        ...(request.schema
          ? {
              responseMimeType: 'application/json',
              responseSchema: geminiSchema(request.schema),
            }
          : {}),
      },
    };
  }
  return {
    model: model.id,
    messages: [
      ...(request.system ? [{ role: 'system', content: request.system }] : []),
      ...request.messages.map((message) => ({
        role: message.role,
        content: message.text,
      })),
    ],
    max_tokens: maxTokens,
    ...(stream ? { stream: true } : {}),
    ...(request.schema && model.structured
      ? {
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'flipwise', strict: true, schema: request.schema },
          },
        }
      : {}),
  };
}

function endpoint(provider: Provider, model: string, stream: boolean) {
  return provider === 'gemini'
    ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`
    : 'https://openrouter.ai/api/v1/chat/completions';
}

/** Visible text of one response object (a whole reply or one streamed chunk). */
function chunkText(provider: Provider, data: any, stream: boolean): string {
  if (provider === 'gemini')
    return (data?.candidates?.[0]?.content?.parts ?? [])
      .filter((part: any) => !part.thought)
      .map((part: any) => part.text ?? '')
      .join('');
  const choice = data?.choices?.[0];
  return (stream ? choice?.delta?.content : choice?.message?.content) ?? '';
}

/** Reads a server-sent event stream, handing each `data:` payload to `onData`. */
async function readEvents(
  response: Response,
  onData: (data: unknown) => void,
) {
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let data: unknown;
    try {
      data = JSON.parse(payload);
    } catch {
      return;
    }
    if (data && typeof data === 'object' && 'error' in data)
      throw new Error('Stream error');
    onData(data);
  };
  const reader = response.body?.getReader();
  if (!reader) {
    (await response.text()).split(/\r?\n/).forEach(handle);
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split(/\r?\n/);
    buffer = done ? '' : (lines.pop() ?? '');
    lines.forEach(handle);
    if (done) break;
  }
}

/** Seconds a model may take to start answering before the next one is tried. */
const firstByteTimeout = 25_000;

async function run(
  feature: Feature,
  request: AiRequest,
  onText?: (text: string) => void,
  signal?: AbortSignal,
): Promise<AiReply> {
  const settings = await getAiSettings();
  const provider = await resolveProvider(settings.provider);
  const key = await getKey(provider);
  if (!settings.enabled || !key)
    throw new AiError(
      'setup',
      'AI is not set up yet. Turn on the AI power-up and connect OpenRouter or Gemini in Settings.',
    );
  const name = providerName(provider);
  let models: AiModel[];
  try {
    models = await cachedModels(provider, key);
  } catch (error) {
    throw new AiError(
      'network',
      error instanceof Error && /key did not work/.test(error.message)
        ? `${name} rejected your key. Reconnect it in Settings → AI.`
        : `Can't reach ${name}. Check your connection and try again.`,
    );
  }
  const chain = modelChain(provider, feature, models, settings.models[feature]);
  if (!chain.length)
    throw new AiError(
      'models',
      `Your ${name} key has no text models available. Check it in Settings → AI.`,
    );
  const stream = Boolean(onText);
  let earliest = nextReset(provider);
  let hadError = false;
  let offline = false;
  // Up to three real attempts; models already out or cooling down are skipped without using one,
  // so a spent top choice falls through to the next instead of ending in "Out for today".
  let attempts = 0;
  for (const model of chain) {
    if (attempts >= 3) break;
    if (unavailableModels.has(model.id)) continue;
    const current = await usage(provider, model.id);
    const shared =
      provider === 'openrouter' ? await usage(provider, 'all') : undefined;
    if (shared?.out) throw new AiUnavailable(nextReset(provider));
    if (current.out) continue;
    if (current.blockedUntil && current.blockedUntil > Date.now()) {
      earliest = new Date(Math.min(+earliest, current.blockedUntil));
      continue;
    }
    attempts++;
    await updateUsage(provider, model.id, {}, true);
    if (provider === 'openrouter') await updateUsage(provider, 'all', {}, true);
    let text = '';
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), firstByteTimeout);
    const abort = () => timeout.abort();
    signal?.addEventListener('abort', abort);
    try {
      let response: Response;
      for (let attempt = 0; ; attempt++) {
        response = await fetch(endpoint(provider, model.id, stream), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(provider === 'gemini'
              ? { 'x-goog-api-key': key }
              : { Authorization: `Bearer ${key}` }),
          },
          body: JSON.stringify(requestBody(provider, model, request, stream)),
          signal: timeout.signal,
        });
        if (
          response.status !== 400 ||
          attempt > 0 ||
          provider !== 'gemini' ||
          !thinkingConfig(model.id)
        )
          break;
        const detail = await response.clone().text().catch(() => '');
        if (!/thinking/i.test(detail)) break;
        noThinking.add(model.id);
      }
      clearTimeout(timer);
      if (response.status === 429) {
        const until = await recordRateLimit(provider, model.id, response);
        earliest = new Date(Math.min(+earliest, until));
        continue;
      }
      if (!response.ok) {
        const detail = await response.clone().text().catch(() => '');
        if (
          response.status === 401 ||
          /API_KEY_INVALID|API key not valid|invalid api key|No auth credentials/i.test(detail)
        )
          throw new AiError(
            'key',
            `${name} rejected your key. Reconnect it in Settings → AI.`,
          );
        // This model isn't usable with this key: try the next one without spending an attempt.
        if (
          response.status === 404 ||
          response.status === 403 ||
          /NOT_FOUND|not found|not supported|not available/i.test(detail)
        ) {
          unavailableModels.add(model.id);
          attempts--;
          continue;
        }
        hadError = true;
        continue;
      }
      if (stream) {
        await readEvents(response, (data) => {
          const piece = chunkText(provider, data, true);
          if (!piece) return;
          text += piece;
          onText!(text);
        });
      } else text = chunkText(provider, await response.json(), false);
      if (!text.trim()) {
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
    } catch (error) {
      if (error instanceof AiError) throw error;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      // Words already shown can't be taken back by switching models mid-answer.
      if (text)
        throw new AiError(
          'provider',
          'The answer was cut off. Ask again to get the rest.',
        );
      if (error instanceof TypeError) offline = true;
      else hadError = true;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
  if (offline && !hadError)
    throw new AiError(
      'network',
      `Can't reach ${name}. Check your connection and try again.`,
    );
  if (hadError || offline)
    throw new AiError(
      'provider',
      `${name} couldn't answer just now. Try again in a moment.`,
    );
  throw new AiUnavailable(
    earliest,
    +earliest < +nextReset(provider)
      ? 'Temporarily rate limited'
      : 'Out for today',
  );
}

/** One complete reply; pass a schema for JSON. */
export function generate(
  feature: Feature,
  prompt: string | AiRequest,
  schema?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<AiReply> {
  const request =
    typeof prompt === 'string'
      ? { messages: [{ role: 'user' as const, text: prompt }], schema }
      : { ...prompt, schema: prompt.schema ?? schema };
  return run(feature, request, undefined, signal);
}

/** Streams a reply: `onText` receives the text so far after every chunk. */
export function streamReply(
  feature: Feature,
  request: AiRequest,
  onText: (text: string) => void,
  signal?: AbortSignal,
): Promise<AiReply> {
  return run(feature, request, onText, signal);
}
