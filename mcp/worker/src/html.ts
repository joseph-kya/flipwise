/** Tiny server-rendered pages (consent, hand-off, errors). Every dynamic string is escaped. */
export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `body{font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:3rem auto;padding:0 1rem;color:#1d1d1f;background:#fafafa}
h1{font-size:1.35rem}.card{background:#fff;border:1px solid #e3e3e8;border-radius:12px;padding:1.25rem}
label{display:flex;gap:.6rem;align-items:flex-start;margin:.6rem 0}small{color:#6e6e73}
.warn{background:#fff7e6;border:1px solid #f5d08a;border-radius:8px;padding:.5rem .75rem;margin:.75rem 0}
button{font:inherit;padding:.6rem 1.1rem;border-radius:8px;border:1px solid #c7c7cc;background:#fff;cursor:pointer}
button.primary{background:#1d4ed8;color:#fff;border-color:#1d4ed8}.row{display:flex;gap:.6rem;margin-top:1rem}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}.card{background:#1c1c1e;border-color:#333}button{background:#2c2c2e;color:#eee;border-color:#444}small{color:#aaa}.warn{background:#3a2e10;border-color:#7a5a12}}`;

export function page(title: string, body: string, opts: { nonce?: string; status?: number; headers?: Headers; referrerPolicy?: 'strict-origin' } = {}): Response {
  const headers = opts.headers ?? new Headers();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', opts.referrerPolicy ?? 'no-referrer');
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'${opts.nonce ? `; script-src 'nonce-${opts.nonce}'` : ''}`,
  );
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`,
    { status: opts.status ?? 200, headers },
  );
}

export const errorPage = (message: string, status = 400) =>
  page('Flipwise connection', `<h1>Couldn’t connect Flipwise</h1><div class="card"><p>${esc(message)}</p><p><small>Close this window and start the connection again from your AI app.</small></p></div>`, { status });

export interface ConsentView {
  handle: string;
  clientName: string;
  clientDomain?: string;
  redirectHost: string;
  redirectIsLoopback: boolean;
  writeRequested: boolean;
}

export function consentPage(v: ConsentView, headers: Headers): Response {
  const who = v.clientDomain ? `${esc(v.clientName)} <small>(${esc(v.clientDomain)})</small>` : `${esc(v.clientName)} <small>(unverified name)</small>`;
  return page(
    'Connect Flipwise',
    `<h1>Connect Flipwise to ${who}</h1>
<div class="card"><form method="post" action="/authorize">
<input type="hidden" name="handle" value="${esc(v.handle)}">
<p>After you approve, you’ll sign in to Flipwise and access is sent to <b>${esc(v.redirectHost)}</b>.</p>
${v.redirectIsLoopback ? '<p class="warn">This goes to an app on this computer (localhost). Only continue if you started it.</p>' : ''}
<label><input type="checkbox" checked disabled> <span><b>Read your flashcards</b> <small>(flipwise:read, always)</small><br><small>Subjects, decks, cards, notes and due counts.</small></span></label>
<label><input type="checkbox" name="write" value="1"${v.writeRequested ? ' checked' : ''}> <span><b>Change your flashcards</b> <small>(flipwise:write, optional)</small><br><small>Create, edit, move and soft-delete subjects, decks and cards. Your devices sync the changes. Tick this so your AI can set up your courses for you (“Onboard me”).</small></span></label>
<div class="row"><button class="primary" name="decision" value="approve">Continue to sign-in</button><button name="decision" value="deny">Cancel</button></div>
</form></div>`,
    { headers },
  );
}

/** Same-origin auto-submit so the browser-binding cookie (SameSite=Lax) is sent to /auth/finish. */
export function handoffPage(action: string, sealed: string, nonce: string): Response {
  return page(
    'Finishing sign-in',
    `<h1>Finishing sign-in…</h1><div class="card"><form id="f" method="post" action="${esc(action)}"><input type="hidden" name="h" value="${esc(sealed)}"><button class="primary">Continue</button></form></div>
<script nonce="${nonce}">document.getElementById('f').submit()</script>`,
    { nonce, referrerPolicy: 'strict-origin' },
  );
}
