// markShift Worker: serves the website and the /api/convert endpoint.
//
//   POST /api/convert   multipart/form-data: file=<.md file>, format=pdf|docx|html|json|txt, filename=<optional>
//                       or raw Markdown body (Content-Type: text/markdown) with ?format=...&filename=...
//   GET  /api           short usage description (no key needed)
//
// Auth: "Authorization: Bearer <API_KEY>" or "X-API-Key: <API_KEY>".

import { toJson, toStandaloneHtml, toText } from './render.js';
import { toDocx } from './docx.js';
import { BrowserLimitError, toPdf } from './pdf.js';

const FORMATS = {
  pdf: { type: 'application/pdf', ext: 'pdf' },
  docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  html: { type: 'text/html; charset=utf-8', ext: 'html' },
  json: { type: 'application/json; charset=utf-8', ext: 'json' },
  txt: { type: 'text/plain; charset=utf-8', ext: 'txt' },
};
const FORMAT_ALIASES = { word: 'docx', text: 'txt', md: null };
const ALLOWED_UPLOAD_EXT = /\.(md|markdown|txt)$/i;
const RAW_TYPES = /^(text\/markdown|text\/x-markdown|text\/plain)\b/i;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-API-Key',
  'Access-Control-Expose-Headers': 'Content-Disposition',
  'Access-Control-Max-Age': '86400',
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra },
  });

const errorResponse = (e) => json(e.status, { error: e.code, message: e.message });

// ---- Auth ----
async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

async function checkAuth(request, env) {
  if (!env.API_KEY) {
    throw new ApiError(503, 'api_not_configured', 'The API key has not been set up on the server yet.');
  }
  const header = request.headers.get('Authorization') || '';
  const given = header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || request.headers.get('X-API-Key')?.trim() || '';
  if (!given) throw new ApiError(401, 'unauthorized', 'Send your API key as "Authorization: Bearer <key>".');
  // Compare hashes so the check takes the same time whatever the key.
  const [a, b] = await Promise.all([sha256(given), sha256(env.API_KEY)]);
  if (!crypto.subtle.timingSafeEqual(a, b)) throw new ApiError(401, 'unauthorized', 'The API key is not valid.');
}

// ---- Input ----
function normaliseFormat(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/^\./, '');
  if (!raw) throw new ApiError(400, 'format_missing', `Add a "format" field: one of ${Object.keys(FORMATS).join(', ')}.`);
  const f = raw in FORMAT_ALIASES ? FORMAT_ALIASES[raw] : raw;
  if (!f || !FORMATS[f]) {
    throw new ApiError(400, 'unsupported_format', `"${raw}" is not supported. Use one of ${Object.keys(FORMATS).join(', ')}.`);
  }
  return f;
}

function cleanName(name) {
  const base = String(name || '')
    .replace(/\.(md|markdown|txt)$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 100);
  return base || 'document';
}

function checkText(text) {
  if (text.includes('\u0000')) throw new ApiError(400, 'not_text', 'The file does not look like a text/Markdown file.');
  if (!text.trim()) throw new ApiError(400, 'empty_file', 'The Markdown is empty.');
  return text;
}

async function readInput(request, url, maxBytes) {
  const contentType = request.headers.get('Content-Type') || '';
  const declared = Number(request.headers.get('Content-Length') || 0);
  // Multipart adds a little overhead around the file itself.
  if (declared && declared > maxBytes + 16384) {
    throw new ApiError(413, 'file_too_large', `The file is larger than ${Math.round(maxBytes / 1024)} KB.`);
  }

  if (/^multipart\/form-data/i.test(contentType)) {
    let form;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, 'bad_request', 'Could not read the upload. Send it as multipart/form-data with a "file" field.');
    }
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      throw new ApiError(400, 'file_missing', 'Attach the Markdown file in a field named "file".');
    }
    if (file.name && !ALLOWED_UPLOAD_EXT.test(file.name)) {
      throw new ApiError(400, 'unsupported_file', 'Upload a .md, .markdown or .txt file.');
    }
    if (file.size > maxBytes) {
      throw new ApiError(413, 'file_too_large', `The file is larger than ${Math.round(maxBytes / 1024)} KB.`);
    }
    return {
      markdown: checkText(await file.text()),
      format: normaliseFormat(form.get('format') ?? url.searchParams.get('format')),
      filename: cleanName(form.get('filename') || url.searchParams.get('filename') || file.name),
    };
  }

  if (RAW_TYPES.test(contentType)) {
    const format = normaliseFormat(url.searchParams.get('format'));
    const text = await request.text();
    if (new TextEncoder().encode(text).length > maxBytes) {
      throw new ApiError(413, 'file_too_large', `The Markdown is larger than ${Math.round(maxBytes / 1024)} KB.`);
    }
    return { markdown: checkText(text), format, filename: cleanName(url.searchParams.get('filename')) };
  }

  throw new ApiError(
    415,
    'unsupported_content_type',
    'Send the file as multipart/form-data (field "file"), or raw Markdown with Content-Type: text/markdown.',
  );
}

// ---- Conversion ----
async function convert(env, { markdown, format, filename }) {
  switch (format) {
    case 'html':
      return toStandaloneHtml(markdown, filename);
    case 'json':
      return toJson(markdown);
    case 'txt':
      return toText(markdown);
    case 'docx':
      return toDocx(markdown, filename);
    case 'pdf':
      try {
        return await toPdf(env, markdown, filename);
      } catch (e) {
        if (e instanceof BrowserLimitError) {
          throw new ApiError(429, 'pdf_limit_reached', 'The daily PDF allowance has been used up. Try again tomorrow, or choose another format.');
        }
        console.log('PDF failed:', e && e.stack || e);
        throw new ApiError(502, 'pdf_failed', 'The PDF could not be created. Try again, or choose another format.');
      }
  }
}

async function handleConvert(request, env, url) {
  await checkAuth(request, env);
  const maxBytes = Number(env.MAX_UPLOAD_BYTES) || 1048576;
  const input = await readInput(request, url, maxBytes);
  const body = await convert(env, input);
  const { type, ext } = FORMATS[input.format];
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${input.filename}.${ext}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...CORS,
    },
  });
}

const USAGE = {
  name: 'markShift API',
  endpoint: 'POST /api/convert',
  auth: 'Authorization: Bearer <API_KEY>',
  body: {
    'multipart/form-data': { file: '.md, .markdown or .txt file (required)', format: Object.keys(FORMATS).join(' | '), filename: 'optional output name' },
    'text/markdown': 'raw Markdown body, with ?format=...&filename=... in the URL',
  },
  example: 'curl -X POST https://<host>/api/convert -H "Authorization: Bearer KEY" -F "file=@notes.md" -F "format=pdf" -o notes.pdf',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      try {
        if (url.pathname === '/api' || url.pathname === '/api/') {
          if (request.method !== 'GET') throw new ApiError(405, 'method_not_allowed', 'Use GET /api or POST /api/convert.');
          return json(200, USAGE);
        }
        if (url.pathname === '/api/convert') {
          if (request.method === 'GET') return json(200, USAGE);
          if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Use POST /api/convert.');
          return await handleConvert(request, env, url);
        }
        throw new ApiError(404, 'not_found', 'Unknown API path. Use POST /api/convert.');
      } catch (e) {
        if (e instanceof ApiError) return errorResponse(e);
        console.log('Unexpected error:', e && e.stack || e);
        return json(500, { error: 'internal_error', message: 'Something went wrong while converting the file.' });
      }
    }

    // Everything else is the website.
    return env.ASSETS.fetch(request);
  },
};
