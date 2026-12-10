import { fetchWithAuth } from '../utils/fetchWithAuth';
import type { ItemDetail, OrderDetail, PartDetail, PoDetail, SearchResult } from '../types/materialSearch';

/**
 * Search page: look up an item or an order. Read-only endpoints, admin only (see backend/routes/materialSearch.js).
 */
async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetchWithAuth(url, { signal });
  let json: { ok?: boolean; data?: T; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: fall through to the generic error below
  }
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.error || `Search request failed (${res.status})`);
  }
  return json.data;
}

export const searchMaterial = (q: string, signal?: AbortSignal) =>
  getJson<SearchResult>(`/api/material-search?q=${encodeURIComponent(q)}`, signal);

export const fetchSearchItem = (itemNo: string, signal?: AbortSignal) =>
  getJson<ItemDetail>(`/api/material-search/item?itemNo=${encodeURIComponent(itemNo)}`, signal);

export const fetchSearchOrder = (ordNo: string, signal?: AbortSignal) =>
  getJson<OrderDetail>(`/api/material-search/order?ordNo=${encodeURIComponent(ordNo)}`, signal);

export const fetchSearchPart = (code: string, signal?: AbortSignal) =>
  getJson<PartDetail>(`/api/material-search/part?code=${encodeURIComponent(code)}`, signal);

export const fetchSearchPo = (docuNo: string, signal?: AbortSignal) =>
  getJson<PoDetail>(`/api/material-search/po?docuNo=${encodeURIComponent(docuNo)}`, signal);
