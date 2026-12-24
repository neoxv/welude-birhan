import { ApiFailure } from '../../../api.ts';

/** Whether the server said no. Otherwise nobody knows what became of the scan. */
export const isRefused = (error: Error): boolean =>
  error instanceof ApiFailure && error.status !== undefined && error.status < 500;
