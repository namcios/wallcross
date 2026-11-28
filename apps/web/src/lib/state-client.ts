export function isRemoteStateConfigured(): boolean {
  return Boolean(process.env.WALLCROSS_STATE_URL && process.env.WALLCROSS_STATE_TOKEN);
}

export async function callRemoteState<T>(payload: Record<string, unknown>): Promise<T> {
  const url = process.env.WALLCROSS_STATE_URL;
  const token = process.env.WALLCROSS_STATE_TOKEN;
  if (!url || !token) {
    throw new Error('WALLCROSS_STATE_URL and WALLCROSS_STATE_TOKEN are not configured');
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      (data as { error?: string }).error || `Remote state request failed (${res.status})`,
    );
  }
  return data as T;
}
