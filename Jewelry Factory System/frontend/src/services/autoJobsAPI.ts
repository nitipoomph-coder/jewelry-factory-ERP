import { fetchWithAuth } from '../utils/fetchWithAuth';
import type { AutoJobsStatus } from '../types/autoJobs';

/**
 * Auto Jobs status and test mail. Admin only (see backend/routes/autoJobs.js). No database behind it.
 */
async function readJson<T>(res: Response): Promise<{ ok?: boolean; data?: T; error?: string }> {
  try {
    return await res.json();
  } catch {
    return {}; // non-JSON body: the callers fall back to a generic message
  }
}

export async function fetchAutoJobsStatus(signal?: AbortSignal): Promise<AutoJobsStatus> {
  const res = await fetchWithAuth('/api/admin/auto-jobs/status', { signal });
  const json = await readJson<AutoJobsStatus>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Auto Jobs request failed (${res.status})`);
  return json.data;
}

/** Sends ONE [TEST] mail of the job to its configured recipients. Returns the job's result message. */
export async function sendAutoJobTest(jobId: string): Promise<string> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/test`, { method: 'POST' });
  const json = await readJson<{ status: string; message: string }>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Test mail failed (${res.status})`);
  return json.data.message;
}
