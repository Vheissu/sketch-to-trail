// HTTP handlers for /api. Used by the production server and by the Vite dev
// server, so both behave the same.

import { readConfig, askForJson, UpstreamError } from './openai.js';
import { INTERPRET_SCHEMA, INTERPRET_SYSTEM, EDIT_SCHEMA, EDIT_SYSTEM } from './prompts.js';
import { normaliseCourse, validateCourse, applyOperations, diffCourses, describeCourse } from '../shared/course.js';

const MAX_BODY = 14 * 1024 * 1024;
// Past this we stop reading and drop the connection; between MAX_BODY and
// here we drain the rest so the client gets a real 413 instead of a reset.
const HARD_BODY_LIMIT = 64 * 1024 * 1024;
const IMAGE_TYPES = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/;

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function fail(res, status, code, message, extra = {}) {
  send(res, status, { error: { code, message, retryable: status >= 500 || status === 429, ...extra } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        chunks.length = 0;
      }
      if (size > HARD_BODY_LIMIT) {
        reject(Object.assign(new Error('The upload is too large.'), { status: 413 }));
        req.destroy();
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('The upload is too large. Use a photo under 10 MB.'), { status: 413 }));
        return;
      }
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('The request body was not valid JSON.'), { status: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!tooLarge) reject(err);
    });
  });
}

async function handleInterpret(req, res, config) {
  const body = await readBody(req);
  const image = typeof body.image === 'string' ? body.image : '';
  if (!IMAGE_TYPES.test(image)) {
    return fail(res, 400, 'bad_image', 'That file is not a photo the interpreter can read. Use a PNG, JPEG or WebP image.');
  }
  const aspect = Number(body.aspect);
  if (!Number.isFinite(aspect) || aspect < 0.3 || aspect > 3.2) {
    return fail(res, 400, 'bad_image', 'That photo has an unusable shape. Try a photo of a single page.');
  }
  // The browser turns a portrait photo to landscape before sending it, and
  // says so here, so the traced positions can be turned back.
  const rotated = body.rotated === true;
  const modelAspect = rotated ? 1 / aspect : aspect;
  if (!config.live) {
    return fail(
      res,
      503,
      'no_credentials',
      'Live interpretation needs an API key on the server. Add OPENAI_API_KEY to .env and restart, or ride one of the bundled trails.',
    );
  }

  const hint = typeof body.hint === 'string' ? body.hint.trim().slice(0, 200) : '';
  const userText = [
    'Trace this sketch. The photo is ' + (modelAspect >= 1 ? 'landscape' : 'portrait') + ', width/height = ' + modelAspect.toFixed(3) + '.',
    hint ? `Note from the rider: ${hint}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await askForJson(config, {
    system: INTERPRET_SYSTEM,
    name: 'course_trace',
    schema: INTERPRET_SCHEMA,
    maxOutputTokens: 6000,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: userText },
          { type: 'input_image', image_url: image, detail: 'high' },
        ],
      },
    ],
  });

  if (!raw.usable || (Array.isArray(raw.problems) && raw.problems.length)) {
    return fail(res, 422, 'ambiguous_sketch', 'This sketch cannot be ridden as one course yet.', {
      problems: (raw.problems || []).slice(0, 6),
    });
  }

  // Positions come back in the frame of the image the model saw.
  const back = (p) => (rotated && p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.y, y: 1 - p.x } : p);
  const landmarks = (raw.landmarks || []).map((lm) => {
    const anchor = back({ x: lm.x, y: lm.y });
    const word = back({
      x: Number.isFinite(lm.label_x) ? lm.label_x : lm.x,
      y: Number.isFinite(lm.label_y) ? lm.label_y : lm.y,
    });
    return { type: lm.type, label: lm.label, x: anchor.x, y: anchor.y, lx: word.x, ly: word.y };
  });
  const normalised = normaliseCourse(
    {
      title: raw.title,
      route: (raw.route || []).map(back),
      start: back(raw.start),
      finish: back(raw.finish),
      // x/y is the spot on the trail; lx/ly is where the word is written.
      landmarks,
      notes: raw.notes,
    },
    { aspect, source: 'interpreted' },
  );

  if (!normalised.course) {
    return fail(res, 422, 'unusable_course', normalised.errors[0]?.message || 'The sketch could not be turned into a course.', {
      problems: normalised.errors.map((e) => e.message),
    });
  }
  const check = validateCourse(normalised.course);
  if (!check.ok) {
    return fail(res, 422, 'unusable_course', check.errors[0].message, { problems: check.errors.map((e) => e.message) });
  }
  return send(res, 200, {
    course: normalised.course,
    warnings: [...normalised.warnings, ...check.warnings],
    model: config.model,
  });
}

async function handleEdit(req, res, config) {
  const body = await readBody(req);
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
  if (!instruction) return fail(res, 400, 'bad_request', 'Type what you want changed on the trail.');
  if (instruction.length > 300) return fail(res, 400, 'bad_request', 'That request is too long. Keep it to a sentence or two.');
  if (!config.live) {
    return fail(
      res,
      503,
      'no_credentials',
      'Text edits need an API key on the server. Add OPENAI_API_KEY to .env and restart.',
    );
  }

  const normalised = normaliseCourse(body.course, { source: body.course?.source || 'interpreted' });
  if (!normalised.course) return fail(res, 400, 'bad_request', 'The current course could not be read.');
  const check = validateCourse(normalised.course);
  if (!check.ok) return fail(res, 400, 'bad_request', `The current course is not valid: ${check.errors[0].message}`);
  const current = normalised.course;

  const raw = await askForJson(config, {
    system: EDIT_SYSTEM,
    name: 'course_edit',
    schema: EDIT_SCHEMA,
    maxOutputTokens: 3000,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: `Current course:\n${describeCourse(current)}\n\nRider's request: ${instruction}`,
          },
        ],
      },
    ],
  });

  if (raw.status !== 'applied' || !Array.isArray(raw.operations) || !raw.operations.length) {
    return fail(res, 422, 'edit_not_applied', raw.message || 'I could not work out what to change. Try naming a feature on the trail.', {
      problems: [raw.message || 'I could not work out what to change.'],
    });
  }

  const applied = applyOperations(current, raw.operations);
  if (!applied.ok) {
    return fail(res, 422, 'edit_not_applied', applied.error, { problems: [applied.error] });
  }
  return send(res, 200, {
    course: applied.course,
    changes: applied.changes,
    diff: diffCourses(current, applied.course),
    message: raw.message || 'Trail updated.',
    warnings: applied.warnings || [],
    model: config.model,
  });
}

/** Returns true when the request was an /api route. */
export function createApiHandler(env = process.env) {
  const config = readConfig(env);
  return async function handleApi(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname.replace(/^\/api\/?/, '');
    try {
      if (req.method === 'GET' && route === 'status') {
        return send(res, 200, {
          live: config.live,
          model: config.live ? config.model : null,
          message: config.live
            ? 'Live interpretation is ready.'
            : 'No API key is configured, so only the bundled trails can be ridden.',
        });
      }
      if (req.method === 'POST' && route === 'interpret') return await handleInterpret(req, res, config);
      if (req.method === 'POST' && route === 'edit') return await handleEdit(req, res, config);
      return fail(res, 404, 'not_found', 'No such endpoint.');
    } catch (err) {
      if (err instanceof UpstreamError) {
        return fail(res, err.status, err.status === 503 ? 'no_credentials' : 'upstream_error', err.message, {
          retryable: err.retryable,
        });
      }
      if (err?.status === 413 || err?.status === 400) {
        return fail(res, err.status, 'bad_request', err.message);
      }
      console.error('[api]', err);
      return fail(res, 500, 'server_error', 'Something went wrong on the server. Try again.');
    }
  };
}
