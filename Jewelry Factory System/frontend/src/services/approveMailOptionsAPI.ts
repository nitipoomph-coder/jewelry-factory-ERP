import { fetchWithAuth } from '../utils/fetchWithAuth';

/**
 * Excel file On/Off switch of the Approve Date mail (the BBC orders file on the mail). Admin only (see backend/routes/autoJobs.js).
 * Saved on the backend machine (data/approve-date-options.json, no database); every Approve Date mail from then on follows it.
 */
export interface ExcelSwitch {
  /** true = the mail carries the file; false when nothing was saved yet */
  enabled: boolean;
  /** When and by whom it was last changed; null when it was never changed */
  changedAt: string | null;
  changedBy: string | null;
}

const SWITCH_URL = '/api/admin/auto-jobs/approveDate/excel-switch';

async function readSwitch(res: Response, fallback: string): Promise<ExcelSwitch> {
  let json: { ok?: boolean; data?: ExcelSwitch; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: the generic message below
  }
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `${fallback} (${res.status})`);
  return json.data;
}

export async function fetchExcelSwitch(signal?: AbortSignal): Promise<ExcelSwitch> {
  return readSwitch(await fetchWithAuth(SWITCH_URL, { signal }), 'Could not read the Excel switch');
}

export async function setExcelSwitch(enabled: boolean): Promise<ExcelSwitch> {
  const res = await fetchWithAuth(SWITCH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  return readSwitch(res, 'Could not change the Excel switch');
}
