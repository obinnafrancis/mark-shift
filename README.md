# markShift

A lightweight, 100% client-side Markdown converter with live GitHub-flavored preview and instant multi-format downloads.

## Features
- **Zero Backend / 100% Private:** All parsing and file generation runs directly in your browser.
- **Drag & Drop Upload:** Load `.md`, `.markdown`, or `.txt` files or paste raw Markdown directly.
- **Multi-Format Export:** Convert and download as **PDF** (default), **Word (`.docx`)**, **HTML**, **JSON AST**, or **Plain Text (`.txt`)**.

## Quick Deploy
Open `index.html` locally in any browser, or host it for free on **GitHub Pages**, **Netlify**, or **Vercel** with zero build steps.

## Conversion API
The same conversions are available over HTTP from the Cloudflare Worker: upload a `.md` file, choose the output format, get the file back.

```bash
curl -X POST https://markshift.obinnafrancis01.workers.dev/api/convert \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -F "file=@report.md" -F "format=pdf" -o report.pdf
```

Unlike the website, the API converts on Cloudflare's servers, so files are sent there to be converted (they aren't stored). See [API.md](API.md) for formats, errors, limits and setup.
