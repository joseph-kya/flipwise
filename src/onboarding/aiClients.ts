/** The MCP link and per-app plugin walkthroughs for "Connect your AI" (onboarding + Settings › Setup). */

/** Remote MCP endpoint (mcp/worker). Override per build with VITE_MCP_URL. */
export const MCP_URL: string =
  (import.meta.env.VITE_MCP_URL as string | undefined)?.trim() || 'https://flipwise-mcp.joseph-kya.workers.dev/mcp';

/** What the user says once connected; the server's instructions map it to `onboarding_guide`. */
export const ONBOARD_PHRASE = 'Onboard me to Flipwise';

export type AiClientId = 'chatgpt' | 'claude';

/** Which mock screen the animated walkthrough shows for a step. */
export type DemoScreen = 'settings' | 'toggle' | 'paste' | 'consent' | 'chat';

export interface WalkStep {
  screen: DemoScreen;
  title: string;
  detail?: string;
  /** The highlighted row label on 'settings' / 'toggle' screens. */
  target?: string;
}

export interface AiClient {
  id: AiClientId;
  name: string;
  href: string;
  /** A neutral tint for the mock window (not a brand reproduction). */
  hue: string;
  note?: string;
  steps: readonly WalkStep[];
}

const consent: WalkStep = {
  screen: 'consent',
  title: 'Sign in with Google',
  detail: 'Use the same Google account as here, and tick “Change your flashcards”.',
};

export const AI_CLIENTS: readonly AiClient[] = [
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    href: 'https://chatgpt.com/',
    hue: '#10a37f',
    note: 'Works on the free plan.',
    steps: [
      { screen: 'settings', title: 'Open Settings › Plugins', target: 'Plugins' },
      { screen: 'paste', title: 'Add a plugin and paste the link', detail: 'Name it Flipwise.' },
      consent,
      { screen: 'chat', title: 'In a new chat, turn on the Flipwise plugin and say:' },
    ],
  },
  {
    id: 'claude',
    name: 'Claude',
    href: 'https://claude.ai/',
    hue: '#d97757',
    note: 'Works on the free plan.',
    steps: [
      { screen: 'settings', title: 'Open Settings › Plugins', target: 'Plugins' },
      { screen: 'paste', title: 'Add a plugin and paste the link', detail: 'Name it Flipwise, then tap Add and Connect.' },
      consent,
      { screen: 'chat', title: 'Start a new chat and say:' },
    ],
  },
];
