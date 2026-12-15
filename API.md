# markShift API

Convert a Markdown file to PDF, Word, HTML, JSON or plain text with one HTTP request.

```
POST https://markshift.obinnafrancis01.workers.dev/api/convert
```

## Authentication

Every conversion request needs the API key:

```
Authorization: Bearer YOUR_API_KEY
```

`X-API-Key: YOUR_API_KEY` also works. Requests without a valid key get `401`.

## Send a file (recommended)

Use `multipart/form-data`:

| Field | Required | Value |
|---|---|---|
| `file` | Yes | A `.md`, `.markdown` or `.txt` file, up to 1 MB |
| `format` | Yes | `pdf`, `docx`, `html`, `json` or `txt` (`word` and `text` also accepted) |
| `filename` | No | Name for the output file, without extension. Defaults to the uploaded file's name |

```bash
curl -X POST https://markshift.obinnafrancis01.workers.dev/api/convert \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -F "file=@report.md" \
  -F "format=pdf" \
  -o report.pdf
```

## Send raw Markdown (alternative)

For tools that can't send file uploads, send the Markdown as the request body with `Content-Type: text/markdown` (or `text/plain`), and put `format` and `filename` in the URL:

```bash
curl -X POST "https://markshift.obinnafrancis01.workers.dev/api/convert?format=docx&filename=report" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: text/markdown" \
  --data-binary @report.md \
  -o report.docx
```

## Response

On success: `200` with the file as the body, the matching `Content-Type`, and
`Content-Disposition: attachment; filename="<name>.<ext>"`.

| Format | Content-Type | What you get |
|---|---|---|
| `pdf` | `application/pdf` | A4 pages, selectable text, code colouring, page numbers |
| `docx` | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` | Native Word document: headings, lists, tables, code, links |
| `html` | `text/html` | One self-contained page with styles built in (works offline) |
| `json` | `application/json` | The Markdown token tree |
| `txt` | `text/plain` | Plain text with structure kept; links shown as `text (url)` |

## Errors

Errors return JSON: `{ "error": "<code>", "message": "<what to do>" }`

| Status | `error` | Meaning |
|---|---|---|
| 400 | `format_missing` | No `format` was sent |
| 400 | `unsupported_format` | `format` isn't one of the five above |
| 400 | `file_missing` | No `file` field in the upload |
| 400 | `unsupported_file` | The file isn't `.md`, `.markdown` or `.txt` |
| 400 | `not_text` / `empty_file` | The file isn't text, or is empty |
| 401 | `unauthorized` | API key missing or wrong |
| 405 | `method_not_allowed` | Use `POST` |
| 413 | `file_too_large` | Over 1 MB |
| 415 | `unsupported_content_type` | Use `multipart/form-data` or `text/markdown` |
| 429 | `pdf_limit_reached` | The daily PDF allowance (free plan) is used up |
| 502 | `pdf_failed` | The PDF couldn't be built this time; retry or pick another format |
| 503 | `api_not_configured` | The server has no API key set yet |

## From a browser or app

Cross-origin requests are allowed, so a web page can call the API with `fetch`:

```js
const form = new FormData();
form.append('file', fileInput.files[0]);
form.append('format', 'docx');

const res = await fetch('https://markshift.obinnafrancis01.workers.dev/api/convert', {
  method: 'POST',
  headers: { Authorization: 'Bearer YOUR_API_KEY' },
  body: form,
});
if (!res.ok) throw new Error((await res.json()).message);
const blob = await res.blob();
```

Anything in browser code is visible to visitors, so don't put the API key in a public web page. Call the API from your own server instead.

## Limits on Cloudflare's free plan

- **PDF:** made by Cloudflare Browser Run, which allows **10 minutes of browser time a day** and **one PDF request every 10 seconds**. After that, PDF requests return `429` until the next day (00:00 UTC).
- **Processing time:** the free plan allows about **10 ms of CPU time per request**. Small and medium documents fit easily for HTML, JSON and text. Word files of more than a few pages can go over it and fail with a Cloudflare error page. The Workers Paid plan (about $5 a month) removes both limits for normal use.
- **Requests:** 100,000 API requests a day. Visits to the website itself don't count, because the site's files are served without running the Worker.

## Setup (owner)

1. In the Cloudflare dashboard, open **Workers & Pages → markshift → Settings → Build** and connect this repository (branch `main`). Cloudflare runs `npx wrangler deploy` on every push.
2. Under **Settings → Variables and Secrets**, add a **Secret** named `API_KEY` with a long random value. Until it's set, the API answers `503`.
3. Browser Run (for PDF) is turned on by the `browser` binding in `wrangler.jsonc`; nothing else to set up.

Local development:

```bash
npm install
echo "API_KEY=dev-key" > .dev.vars   # never commit this file
npx wrangler dev
```

PDF needs Cloudflare's browser, so it only works when deployed (or with `npx wrangler dev --remote`).
