async function fetchTRPC(procedure: string, input: unknown = null): Promise<Response> {
  const inputParam = encodeURIComponent(JSON.stringify({ "0": { json: input } }));
  return fetch(`/api/trpc/${procedure}?batch=1&input=${inputParam}`);
}

export async function trpcQuery<T = any>(procedure: string, input?: unknown): Promise<T> {
  const res = await fetchTRPC(procedure, input ?? null);
  if (!res.ok) throw new Error(`tRPC error: ${res.statusText}`);
  const data = await res.json() as any[];
  if (data[0]?.error) throw new Error(data[0].error.message ?? "tRPC error");
  return data[0].result.data.json as T;
}

export async function trpcMutation<T = any>(procedure: string, input: unknown): Promise<T> {
  const res = await fetch(`/api/trpc/${procedure}?batch=1`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ "0": { json: input } }),
  });
  if (!res.ok) throw new Error(`tRPC error: ${res.statusText}`);
  const data = await res.json() as any[];
  if (data[0]?.error) throw new Error(data[0].error.message ?? "tRPC error");
  return data[0].result.data.json as T;
}
