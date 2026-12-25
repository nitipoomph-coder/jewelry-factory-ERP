import { ApiError } from '../utils/errors';
import { fetchWithAuth } from '../utils/fetchWithAuth';

/**
 * Test mails of the Auto Jobs: the one test address (set on the Test Mail page) and the Send Test button of each job. Admin only (see backend/routes/autoJobs.js).
 * A test mail is the same mail as the real one and goes ONLY to the test address: the one saved on the page, else "testTo" in config/autoJobs.json.
 * It writes nothing: no state, history, ledger, sent file or database row. A failed call throws an ApiError with the HTTP status.
 */
export interface TestAddress {
  /** The address saved on the page; null when none is saved (then the config's "testTo" is used) */
  address: string | null;
  /** When and by whom the page setting was last changed; null when it was never changed */
  changedAt: string | null;
  changedBy: string | null;
  /** "testTo" in config/autoJobs.json, or null */
  configTo: string | null;
  /** The address a test mail goes to now; null when there is none (a test is refused) */
  effective: string | null;
  /** Where `effective` comes from */
  source: 'page' | 'config' | null;
}

export interface TestMailResult {
  /** 'ok' = a mail went out; 'skipped' = the call worked but no mail went out, and message says why */
  status: string;
  message: string;
}

const ADDRESS_URL = '/api/admin/auto-jobs/test-address';

async function readEnvelope<T>(res: Response, fallback: string): Promise<T> {
  let json: { ok?: boolean; data?: T; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: the generic message below
  }
  if (!res.ok || !json.ok || !json.data) throw new ApiError(json.error || `${fallback} (${res.status})`, res.status);
  return json.data;
}

export async function fetchTestAddress(signal?: AbortSignal): Promise<TestAddress> {
  return readEnvelope<TestAddress>(await fetchWithAuth(ADDRESS_URL, { signal }), 'Could not read the test address');
}

/** Saves the test address (exactly one company address); an empty text clears it, so the config's "testTo" is used again. */
export async function setTestAddress(address: string): Promise<TestAddress> {
  const res = await fetchWithAuth(ADDRESS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address }),
  });
  return readEnvelope<TestAddress>(res, 'Could not save the test address');
}

/** Sends one test mail of the job (Old Pending: one per sales group with orders) to the test address only. At most once a minute per job, else 429. */
export async function sendTestMail(jobId: string): Promise<TestMailResult> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/test`, { method: 'POST' });
  return readEnvelope<TestMailResult>(res, 'The test mail failed');
}
