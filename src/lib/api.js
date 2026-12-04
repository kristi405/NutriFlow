import { Platform } from 'react-native';

// Android emulators can't reach the host machine via `localhost` — 10.0.2.2 is the
// standard loopback alias for the AVD. A physical device needs the machine's LAN
// IP instead; override with EXPO_PUBLIC_API_URL in that case.
const DEFAULT_HOST = Platform.OS === 'android' ? '10.0.2.2' : 'localhost';
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? `http://${DEFAULT_HOST}:3000/api/v1`;

// The backend stores and returns only a bare filename for uploaded images/files
// (e.g. ingredient.image_url, lab_report.file_url) — this is the base URL this
// client prepends to build a displayable/openable URL. Configured separately
// from API_URL since in production they can be different hosts/subdomains.
export const FILES_URL = process.env.EXPO_PUBLIC_FILES_URL ?? `http://${DEFAULT_HOST}:3000/files`;

export function toFileUrl(filename) {
  if (!filename) return undefined;
  return `${FILES_URL}/${filename}`;
}

// The server keeps a small preview (webp, ≤480×480, ~16 KB) of every uploaded
// image next to the original (~0.6 MB): {FILES_URL}/thumbs/<name>.webp. Lists
// and small cards show it; full-width views show the original. Anything that
// isn't a server image filename (lab report PDFs, local file:// uris) has none.
export function toThumbUrl(filename) {
  if (!filename || !/\.(jpe?g|png|webp|gif|avif|tiff?)$/i.test(filename) || filename.includes('/')) return undefined;
  return `${FILES_URL}/thumbs/${filename.replace(/\.[^.]+$/, '')}.webp`;
}

// `data` is the parsed error body — the backend sends `{ error }` (validation
// text, English) and sometimes extra fields such as `code`/`recipeIds` for a
// 409 INGREDIENT_IN_USE. `retryAfter` (seconds) comes with a 429 — from the
// body or the Retry-After header.
export class ApiError extends Error {
  constructor(message, status, data = null, retryAfter = undefined) {
    super(message);
    this.status = status;
    this.data = data;
    this.code = data?.code;
    const seconds = Number(data?.retryAfter ?? retryAfter);
    this.retryAfter = Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  }
}

// `message` first: auth routes reply with a serialized Fastify error
// (`{ error: "Bad Request", message: "<real reason>" }`), the catalog/user
// content routes with just `{ error: "<real reason>" }`.
function errorMessageOf(data) {
  return data?.message ?? data?.error ?? 'Request failed';
}

// Session tokens now persist across app restarts (see authStore), so a stale
// token that the server has since revoked/expired needs a way to force a
// fresh login instead of every screen just silently failing forever. Set by
// authStore itself to avoid a circular import.
let onUnauthorized = () => {};
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler;
}

export async function apiRequest(path, { method = 'GET', body, token } = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        // Fastify rejects a JSON content-type on a request with no body
        // (e.g. the bodiless POST/DELETE of article favorites).
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError('Network request failed', 0);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && token) onUnauthorized();
    throw new ApiError(errorMessageOf(data), response.status, data, response.headers.get('retry-after'));
  }
  return data;
}

// For file uploads (multipart/form-data) — fetch sets its own boundary-aware
// Content-Type when the body is a FormData instance, so it must NOT be set manually.
// Uses XMLHttpRequest rather than fetch: Expo's global fetch (expo/fetch)
// can't send React Native's `{ uri, name, type }` file parts in a FormData —
// such an upload fails instantly with a generic network error.
export function apiUpload(path, { fileUri, fileName, mimeType, token }) {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', { uri: fileUri, name: fileName, type: mimeType });

    const request = new XMLHttpRequest();
    request.open('POST', `${API_URL}${path}`);
    if (token) request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.onload = () => {
      let data = null;
      try {
        data = JSON.parse(request.responseText);
      } catch {
        // non-JSON body (e.g. a proxy error page)
      }
      if (request.status >= 200 && request.status < 300) {
        resolve(data);
        return;
      }
      if (request.status === 401 && token) onUnauthorized();
      reject(new ApiError(errorMessageOf(data), request.status, data, request.getResponseHeader('retry-after')));
    };
    request.onerror = () => reject(new ApiError('Network request failed', 0));
    request.send(formData);
  });
}
