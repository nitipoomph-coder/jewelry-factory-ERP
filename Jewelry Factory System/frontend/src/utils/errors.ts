export function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** A failed API call that keeps its HTTP status, for callers that treat "wait a moment" (429) or "not there" (404) apart from a real failure */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** HTTP status of a failed API call; 0 when no answer came back at all */
export function getErrorStatus(error: unknown): number {
  return error instanceof ApiError ? error.status : 0;
}
