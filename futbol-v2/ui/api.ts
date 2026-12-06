const BASE = '/api/futbol-v2';
export async function request<T>(path: string, options: { body?: unknown; token?: string; signal?: AbortSignal } = {}): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { method: options.body === undefined ? 'GET' : 'POST', signal: options.signal,
    headers: options.body === undefined ? {} : { 'Content-Type': 'application/json', 'x-futbol-v2-token': options.token ?? '' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body), cache: 'no-store' });
  const value = await response.json(); if (!response.ok) throw new Error(value.error ?? 'Yerel servis isteği başarısız.'); return value as T;
}
