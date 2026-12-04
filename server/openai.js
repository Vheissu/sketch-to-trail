// Thin wrapper around the OpenAI Responses API. Credentials are read from the
// environment here and never leave the server.

const DEFAULT_MODEL = 'gpt-5.4';

export function readConfig(env = process.env) {
  const apiKey = (env.OPENAI_API_KEY || '').trim();
  const baseUrl = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = (env.SKETCH_MODEL || DEFAULT_MODEL).trim();
  return {
    apiKey,
    baseUrl,
    model,
    live: Boolean(apiKey),
    timeoutMs: Number(env.SKETCH_TIMEOUT_MS) || 75_000,
  };
}

export class UpstreamError extends Error {
  constructor(message, { status = 502, retryable = true, detail = '' } = {}) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.retryable = retryable;
    this.detail = detail;
  }
}

function extractText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text) return payload.output_text;
  const parts = [];
  for (const item of payload?.output || []) {
    if (item?.type !== 'message') continue;
    for (const block of item.content || []) {
      if (block?.type === 'output_text' && typeof block.text === 'string') parts.push(block.text);
    }
  }
  return parts.join('');
}

/**
 * One structured-output call. `messages` uses the Responses input shape,
 * `schema` is a strict JSON Schema. Returns the parsed object.
 */
export async function askForJson(config, { system, messages, schema, name, maxOutputTokens = 4000 }) {
  if (!config.apiKey) {
    throw new UpstreamError('No API key is configured on the server.', { status: 503, retryable: false });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  let response;
  try {
    response = await fetch(`${config.baseUrl}/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        input: [{ role: 'system', content: [{ type: 'input_text', text: system }] }, ...messages],
        text: { format: { type: 'json_schema', name, strict: true, schema } },
        max_output_tokens: maxOutputTokens,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') {
      throw new UpstreamError('The interpreter took too long to answer. Try again.', { status: 504 });
    }
    throw new UpstreamError('Could not reach the interpreter. Check the connection and try again.', { status: 502 });
  }
  clearTimeout(timer);

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const detail = payload?.error?.message || '';
    const retryable = response.status >= 500 || response.status === 429;
    throw new UpstreamError(
      retryable ? 'The interpreter is having trouble right now. Try again in a moment.' : 'The interpreter rejected the request.',
      { status: retryable ? 502 : 400, retryable, detail },
    );
  }
  const text = extractText(payload);
  if (!text) {
    throw new UpstreamError('The interpreter returned an empty answer. Try again.', { status: 502 });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new UpstreamError('The interpreter returned something unreadable. Try again.', { status: 502 });
  }
}
