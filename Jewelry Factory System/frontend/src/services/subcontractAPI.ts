import { fetchWithAuth } from '../utils/fetchWithAuth';
import type { AgingData } from '../types/subcontract';

/**
 * Subcontract Aging Report: open lines of external send documents.
 * Read-only endpoint, admin only (see backend/routes/subcontract.js).
 */
export async function fetchSubcontractAging(months: number, signal?: AbortSignal): Promise<AgingData> {
  const res = await fetchWithAuth(`/api/subcontract/aging?months=${months}`, { signal });
  let json: { ok?: boolean; data?: AgingData; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: fall through to the generic error below
  }
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.error || `Aging Report request failed (${res.status})`);
  }
  return json.data;
}
