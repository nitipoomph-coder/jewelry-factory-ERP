import { fetchWithAuth } from '../utils/fetchWithAuth';

/**
 * Baht table On/Off switch of the silver rate mail (the THB per kilo table under the price). Admin only (see backend/routes/autoJobs.js).
 * Saved on the backend machine (data/silver-mail-options.json, no database); every silver mail from then on follows it, the 08:00 one too.
 */
export interface BahtTableSwitch {
  /** true = the mail has the table (also when nothing was saved yet) */
  enabled: boolean;
  /** When and by whom it was last changed; null when it was never changed */
  changedAt: string | null;
  changedBy: string | null;
}

const SWITCH_URL = '/api/admin/auto-jobs/silverRate/baht-table';

async function readSwitch(res: Response, fallback: string): Promise<BahtTableSwitch> {
  let json: { ok?: boolean; data?: BahtTableSwitch; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: the generic message below
  }
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `${fallback} (${res.status})`);
  return json.data;
}

export async function fetchBahtTableSwitch(signal?: AbortSignal): Promise<BahtTableSwitch> {
  return readSwitch(await fetchWithAuth(SWITCH_URL, { signal }), 'Could not read the baht table switch');
}

export async function setBahtTableSwitch(enabled: boolean): Promise<BahtTableSwitch> {
  const res = await fetchWithAuth(SWITCH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  return readSwitch(res, 'Could not change the baht table switch');
}
