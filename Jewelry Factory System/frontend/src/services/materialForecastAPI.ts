import { fetchWithAuth } from '../utils/fetchWithAuth';
import type { MaterialForecastData, MaterialForecastParams } from '../types/materialForecast';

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
