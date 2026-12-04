// Calls to the server. The server holds the API key; the browser only ever
// sends the sketch and the words typed by the rider.

async function request(path, options = {}, timeoutMs = 95_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, { ...options, signal: controller.signal });
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) {
      const err = body?.error || {};
      return {
        ok: false,
        code: err.code || 'server_error',
        message: err.message || 'The server could not answer. Try again.',
        problems: Array.isArray(err.problems) ? err.problems : [],
        retryable: err.retryable !== false,
      };
    }
    return { ok: true, ...body };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, code: 'timeout', message: 'That took too long. Try again.', problems: [], retryable: true };
    }
    return {
      ok: false,
      code: 'offline',
      message: 'Could not reach the server. Check your connection and try again.',
      problems: [],
      retryable: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

const post = (path, body) =>
  request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function getStatus() {
  return request('/api/status', {}, 8000);
}

export function interpret({ image, aspect, rotated = false }) {
  return post('/api/interpret', { image, aspect, rotated });
}

export function editCourse({ course, instruction }) {
  return post('/api/edit', { course, instruction });
}
