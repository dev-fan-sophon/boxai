import { SELF } from "cloudflare:test";

import { sign } from "../src/auth";

export { sign };
export const SECRET = "test-secret";

export async function post(
  path: string,
  body: unknown,
  options: { secret?: string; timestamp?: number; signature?: string } = {},
): Promise<Response> {
  const raw = JSON.stringify(body);
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const signature = options.signature ?? (await sign(options.secret ?? SECRET, `${timestamp}.${raw}`));
  return SELF.fetch(`https://doc-builder.test${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-boxai-timestamp": String(timestamp),
      "x-boxai-signature": signature,
    },
    body: raw,
  });
}

export function buildBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    job_id: "job-1",
    sandbox_key: "doc:7:42",
    code: "print('hi')",
    ...overrides,
  };
}
