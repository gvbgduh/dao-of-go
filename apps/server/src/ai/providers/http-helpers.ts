const MAX_REST_RESPONSE_BYTES = 1024 * 1024;

export function assertSafeRestBaseUrl(
  rawUrl: string,
  options?: { readonly allowInsecureHttp?: boolean },
): string {
  const normalized = rawUrl.replace(/\/$/, '');
  const parsed = new URL(normalized);
  if (parsed.protocol === 'https:') {
    return normalized;
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (parsed.protocol === 'http:' && (isLoopback || options?.allowInsecureHttp === true)) {
    return normalized;
  }
  throw new Error(`Unsafe REST baseUrl protocol "${parsed.protocol}" (HTTPS required for non-loopback hosts)`);
}

export async function readBoundedResponseJson(
  resp: Response,
  providerLabel: string,
  maxBytes: number = MAX_REST_RESPONSE_BYTES,
): Promise<unknown> {
  if (!resp.ok) {
    await resp.body?.cancel().catch(() => {});
    throw new Error(`${providerLabel} HTTP ${resp.status}`);
  }
  if (!resp.body) {
    const text = await resp.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`${providerLabel} response exceeded ${maxBytes} bytes`);
    }
    return JSON.parse(text) as unknown;
  }

  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`${providerLabel} response exceeded ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks, totalBytes).toString('utf8');
  return JSON.parse(text) as unknown;
}
