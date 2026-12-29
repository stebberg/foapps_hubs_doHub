/**
 * Notifications go through foapps.com: a hub asks it (server to server, with the shared HUB_SECRET) to notify an
 * account, and foapps.com passes it on the ways the person chose for this hub on foapps.com/settings#notifications
 * (the foapps app on iPhone or Android, e-mail, Pushover). The same file is used in every foapps hub that notifies.
 */
export interface AppNotification {
  title: string;
  body?: string;
  /** Where in this hub's web app a tap goes. */
  path?: string;
  /** A later notification with the same id replaces this one. */
  collapseId?: string;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** True when foapps.com sent it to at least one phone. Never throws. */
export async function notifyApp(opts: { foappsUrl: string; hubSecret: string; hub: string; fetcher?: Fetch },
  accountId: number, n: AppNotification): Promise<boolean> {
  if (!opts.hubSecret) return false;
  try {
    const res = await (opts.fetcher ?? fetch)(`${opts.foappsUrl.replace(/\/$/, '')}/api/hub/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.hubSecret}` },
      body: JSON.stringify({ accountId, hub: opts.hub, title: n.title.slice(0, 200), body: (n.body ?? '').slice(0, 1000), path: n.path ?? '/', collapseId: n.collapseId }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    return ((await res.json()) as { sent?: number }).sent! > 0;
  } catch {
    return false;
  }
}

/** Hands Pushover keys this hub kept over to foapps.com (which then sends this hub's notifications there too). */
export async function importPushover(opts: { foappsUrl: string; hubSecret: string; hub: string; fetcher?: Fetch },
  accountId: number, userKey: string, appToken: string): Promise<boolean> {
  if (!opts.hubSecret) return false;
  try {
    const res = await (opts.fetcher ?? fetch)(`${opts.foappsUrl.replace(/\/$/, '')}/api/hub/pushover-import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.hubSecret}` },
      body: JSON.stringify({ accountId, hub: opts.hub, userKey, appToken }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
