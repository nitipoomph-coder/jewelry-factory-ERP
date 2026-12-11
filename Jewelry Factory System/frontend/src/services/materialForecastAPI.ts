import { fetchWithAuth } from '../utils/fetchWithAuth';
import type { MaterialForecastData, MaterialForecastParams, PackagingOrderUse, PackagingStandard, PackagingStockData } from '../types/materialForecast';

/**
 * Material Readiness: open order lines bucketed by findings (FD) and packaging (PK) availability.
 * Read-only endpoint, admin only (see backend/routes/materialForecast.js).
 */
export async function fetchMaterialForecast(
  params: MaterialForecastParams,
  signal?: AbortSignal,
): Promise<MaterialForecastData> {
  const qs = new URLSearchParams({
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    dateBasis: params.dateBasis,
    factory: params.factory,
    material: params.material,
    nearDueDays: String(params.nearDueDays),
  });
  const res = await fetchWithAuth(`/api/material-forecast?${qs.toString()}`, { signal });
  let json: { ok?: boolean; data?: MaterialForecastData; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: fall through to the generic error below
  }
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.error || `Material Readiness request failed (${res.status})`);
  }
  return json.data;
}

/**
 * Standard packaging list of one order line's item and ship-to (reference only: the list has no quantity per piece).
 * Loaded when a line drawer opens.
 */
export async function fetchPackagingStandard(
  itemNo: string,
  shipTo: string,
  signal?: AbortSignal,
): Promise<PackagingStandard> {
  const qs = new URLSearchParams({ itemNo, shipTo });
  const res = await fetchWithAuth(`/api/material-forecast/standard?${qs.toString()}`, { signal });
  let json: { ok?: boolean; data?: PackagingStandard; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: fall through to the generic error below
  }
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.error || `Standard packaging request failed (${res.status})`);
  }
  return json.data;
}

/** Open order lines whose standard packaging list holds one code (reference only). */
export async function fetchPackagingOrders(code: string, signal?: AbortSignal): Promise<PackagingOrderUse> {
  const res = await fetchWithAuth(`/api/material-forecast/packaging-stock/orders?code=${encodeURIComponent(code)}`, { signal });
  let json: { ok?: boolean; data?: PackagingOrderUse; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: fall through to the generic error below
  }
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.error || `Packaging orders request failed (${res.status})`);
  }
  return json.data;
}

/** Packaging codes with a minimum stock: balance, recent use and open purchase lines (read-only, admin only). */
export async function fetchPackagingStock(signal?: AbortSignal): Promise<PackagingStockData> {
  const res = await fetchWithAuth('/api/material-forecast/packaging-stock', { signal });
  let json: { ok?: boolean; data?: PackagingStockData; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // non-JSON body: fall through to the generic error below
  }
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.error || `Packaging stock request failed (${res.status})`);
  }
  return json.data;
}
