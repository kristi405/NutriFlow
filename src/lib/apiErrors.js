import { t as globalT } from 'i18next';
import { ApiError } from '@/lib/api';

/**
 * Rate limits (see NUTRIFLOW_BACKEND API.md): sign-in and some other routes
 * are limited per IP, barcode lookups to 30 a minute. Over the limit the
 * server answers 429 `{ code: "TOO_MANY_REQUESTS", retryAfter }` (seconds).
 */
export function isRateLimitedError(error) {
  return error instanceof ApiError && error.status === 429 && error.code === 'TOO_MANY_REQUESTS';
}

/** "Too many attempts, try again in N minutes / seconds" — `t` defaults to the global i18next. */
export function rateLimitMessage(error, t = globalT) {
  const seconds = error?.retryAfter;
  if (!seconds) return t('common.tooManyRequests');
  if (seconds >= 60) return t('common.tooManyRequestsMinutes', { minutes: Math.ceil(seconds / 60) });
  return t('common.tooManyRequestsSeconds', { seconds: Math.ceil(seconds) });
}
