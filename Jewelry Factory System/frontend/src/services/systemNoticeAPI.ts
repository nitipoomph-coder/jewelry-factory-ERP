import { fetchWithAuth } from '../utils/fetchWithAuth';

export interface SystemNotice {
  active: boolean;
  message: string;
}

/** Whether the "data testing in progress" banner should show for the signed-in user (never for admin). */
export async function fetchSystemNotice(signal?: AbortSignal): Promise<SystemNotice> {
  const res = await fetchWithAuth('/api/system-notice', { signal });
  let json: { ok?: boolean; data?: SystemNotice; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: fall through to the generic error below
  }
  if (!res.ok || !json.ok || !json.data) throw new Error(json.error || `System notice request failed (${res.status})`);
  return json.data;
}
