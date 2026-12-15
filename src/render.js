// Markdown parsing and the HTML / JSON / plain-text outputs.
// Uses the same Markdown settings as the website (GitHub-flavoured, single line breaks kept).

import { Marked } from 'marked';
import hljs from 'highlight.js/lib/common';
import markdownCss from './styles/github-markdown-light.css';
import highlightCss from './styles/highlight-github.css';

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const language = (lang || '').trim().split(/\s+/)[0];
      let body;
      try {
        body = language && hljs.getLanguage(language)
          ? hljs.highlight(text, { language, ignoreIllegals: true }).value
          : escapeHtml(text);
      } catch {
        body = escapeHtml(text);
      }
      const cls = language ? ` class="hljs language-${escapeHtml(language)}"` : ' class="hljs"';
      return `<pre><code${cls}>${body}</code></pre>\n`;
    },
  },
});

export function lex(markdown) {
  return marked.lexer(markdown);
}

export function toHtmlFragment(markdown) {
  return marked.parse(markdown);
}

// Extra rules so nothing is cut off on paper.
const PRINT_CSS = `
@page { size: A4; margin: 16mm 14mm 18mm; }
html, body { background: #fff; }
body { margin: 0; }
.markdown-body { max-width: none; padding: 0; font-size: 11pt; }
.markdown-body pre, .markdown-body pre code { white-space: pre-wrap; word-break: break-word; overflow: visible; }
.markdown-body table { display: table; width: 100%; table-layout: auto; overflow: visible; }
.markdown-body th, .markdown-body td { word-break: break-word; }
.markdown-body img { max-width: 100%; height: auto; }
.markdown-body tr, .markdown-body img, .markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4 { break-inside: avoid; }
.markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4 { break-after: avoid; }
`;

const SCREEN_CSS = `
body { margin: 0; background: #fff; }
.markdown-body { box-sizing: border-box; max-width: 820px; margin: 0 auto; padding: 40px 20px; }
`;

/** A complete, self-contained HTML document (styles inlined, no network needed). */
export function toStandaloneHtml(markdown, title, { print = false } = {}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${markdownCss}</style>
<style>${highlightCss}</style>
<style>${print ? PRINT_CSS : SCREEN_CSS}</style>
</head>
<body>
<article class="markdown-body">
${toHtmlFragment(markdown)}
</article>
</body>
</html>
`;
}

/** The Markdown token tree, the same as the website's JSON export. */
export function toJson(markdown) {
  return JSON.stringify(lex(markdown), null, 2);
}

// ---- Plain text ----

const decodeEntities = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

function inlineText(tokens) {
  if (!tokens) return '';
  return tokens
    .map((t) => {
      switch (t.type) {
        case 'br':
          return '\n';
        case 'image':
          return t.text ? `[${t.text}]` : '';
        case 'link': {
          const label = inlineText(t.tokens) || t.text;
          return t.href && t.href !== label && !t.href.startsWith('#') ? `${label} (${t.href})` : label;
        }
        case 'html':
          return '';
        case 'codespan':
          return decodeEntities(t.text);
        default:
          return t.tokens ? inlineText(t.tokens) : decodeEntities(t.text ?? '');
      }
    })
    .join('');
}

function blockText(tokens, depth = 0) {
  const out = [];
  for (const t of tokens) {
    switch (t.type) {
      case 'space':
        break;
      case 'heading':
      case 'paragraph':
        out.push(inlineText(t.tokens));
        break;
      case 'text':
        out.push(t.tokens ? inlineText(t.tokens) : decodeEntities(t.text));
        break;
      case 'code':
        out.push(t.text);
        break;
      case 'blockquote':
        out.push(blockText(t.tokens, depth).split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'));
        break;
      case 'list': {
        const indent = '  '.repeat(depth);
        const start = Number(t.start) || 1;
        const lines = t.items.map((item, i) => {
          const marker = t.ordered ? `${start + i}.` : '-';
          const check = item.task ? (item.checked ? '[x] ' : '[ ] ') : '';
          const inner = item.tokens.filter((x) => x.type !== 'list');
          const nested = item.tokens.filter((x) => x.type === 'list');
          let line = `${indent}${marker} ${check}${blockText(inner, depth + 1).replace(/\n\n/g, '\n')}`;
          for (const n of nested) line += `\n${blockText([n], depth + 1)}`;
          return line;
        });
        out.push(lines.join('\n'));
        break;
      }
      case 'table': {
        const row = (cells) => cells.map((c) => inlineText(c.tokens)).join('\t');
        out.push([row(t.header), ...t.rows.map(row)].join('\n'));
        break;
      }
      case 'hr':
        out.push('----------');
        break;
      case 'html':
        break;
      default:
        if (t.tokens) out.push(inlineText(t.tokens));
        else if (t.text) out.push(decodeEntities(t.text));
    }
  }
  return out.filter((s) => s !== '').join('\n\n');
}

/** Readable plain text: formatting removed, structure kept. */
export function toText(markdown) {
  return blockText(lex(markdown)).trim() + '\n';
}
