import { saveAs } from 'file-saver';
import { ApiError } from '../utils/errors';
import { fetchWithAuth } from '../utils/fetchWithAuth';
import type { ApprovePeek, AutoJobRunAction, AutoJobsStatus, MailPreview, OldPendingPeek, SalesTargetPeek, SilverPeek } from '../types/autoJobs';

/**
 * Auto Jobs status and the manual run buttons. Admin only (see backend/routes/autoJobs.js).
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

/** The answer to a press on a Run now button. 'skipped' = the call worked but nothing was sent or saved; message says why. */
export interface AutoJobRunResult {
  status: 'ok' | 'skipped';
  message: string;
}

/**
 * Manual run (really sends and/or saves, now, with the latest Kitco price). Returns what happened.
 * 'save' and 'both' write to the database (need dbWrite.enabled and DB_HOST in dbWrite.allowedHosts) and add a row even if today already has one.
 */
export async function runAutoJob(jobId: string, action: AutoJobRunAction): Promise<AutoJobRunResult> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
  const json = await readJson<AutoJobRunResult>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Run failed (${res.status})`);
  return json.data;
}

/**
 * Scheduler On/Off switch (saved on the backend machine, no database). Returns the state now in effect.
 * Turning it off never stops an attempt that is already running; it only stops new runs and retries.
 */
export async function setSchedulerEnabled(enabled: boolean): Promise<boolean> {
  const res = await fetchWithAuth('/api/admin/auto-jobs/scheduler', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const json = await readJson<{ schedulerEnabled: boolean }>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Could not change the scheduler (${res.status})`);
  return json.data.schedulerEnabled;
}

/** The mail as it would be sent now, for the Preview buttons. Read only: nothing is sent or saved. Throws an ApiError: 429 = it is being built already, 404 = the job has no preview. */
export async function fetchMailPreview(jobId: string): Promise<MailPreview> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/preview`);
  const json = await readJson<MailPreview>(res);
  if (!res.ok || !json.ok || !json.data) throw new ApiError(json.error || `Preview failed (${res.status})`, res.status);
  return json.data;
}

/** Current Kitco bar + today's database rows of the silver rate job (read only). */
export async function fetchSilverPeek(jobId: string): Promise<SilverPeek> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/peek`);
  const json = await readJson<SilverPeek>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Price check failed (${res.status})`);
  return json.data;
}

/** Approve Date job: the orders of the open window (last round time until now), read only. */
export async function fetchApprovePeek(jobId: string): Promise<ApprovePeek> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/peek`);
  const json = await readJson<ApprovePeek>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Order check failed (${res.status})`);
  return json.data;
}

/**
 * Approve Date job: downloads the Excel file the next mail would carry (the orders waiting now). Read only: nothing is sent or saved.
 * Returns the file name. A 404 means no order is waiting.
 */
export async function downloadApproveExcel(jobId: string): Promise<string> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/excel`);
  if (!res.ok) {
    const json = await readJson<unknown>(res);
    throw new Error(json.error || `Download failed (${res.status})`);
  }
  const disposition = res.headers.get('Content-Disposition') || '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename="([^"]+)"/i.exec(disposition);
  const filename = encoded ? decodeURIComponent(encoded[1]) : plain ? plain[1] : 'Approve Date.xlsx';
  saveAs(await res.blob(), filename);
  return filename;
}

/** Sales Target job: the figures a manual mail would carry today (month so far), read only. */
export async function fetchSalesTargetPeek(jobId: string): Promise<SalesTargetPeek> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/peek`);
  const json = await readJson<SalesTargetPeek>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Sales check failed (${res.status})`);
  return json.data;
}

/** Old Pending Orders job: the sales names that have old pending orders now, the mail that carries them and its recipients, read only. */
export async function fetchOldPendingPeek(jobId: string): Promise<OldPendingPeek> {
  const res = await fetchWithAuth(`/api/admin/auto-jobs/${encodeURIComponent(jobId)}/peek`);
  const json = await readJson<OldPendingPeek>(res);
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `Order check failed (${res.status})`);
  return json.data;
}
