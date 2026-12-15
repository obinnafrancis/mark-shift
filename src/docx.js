// Markdown to a native Word document (.docx).
// Built from the Markdown tokens, so it opens cleanly in Word, Google Docs, Pages and LibreOffice.

import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { lex } from './render.js';

const MONO = 'Consolas';
const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

const decode = (s = '') =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

const safeUrl = (href) => (/^(https?:|mailto:)/i.test(href || '') ? href : null);

// ---- Inline text (bold, italic, code, links...) ----
function inlineRuns(tokens, style = {}) {
  const runs = [];
  for (const t of tokens || []) {
    switch (t.type) {
      case 'strong':
        runs.push(...inlineRuns(t.tokens, { ...style, bold: true }));
        break;
      case 'em':
        runs.push(...inlineRuns(t.tokens, { ...style, italics: true }));
        break;
      case 'del':
        runs.push(...inlineRuns(t.tokens, { ...style, strike: true }));
        break;
      case 'codespan':
        runs.push(new TextRun({
          ...style,
          text: decode(t.text),
          font: MONO,
          shading: { type: ShadingType.CLEAR, fill: 'EFF1F3', color: 'auto' },
        }));
        break;
      case 'br':
        runs.push(new TextRun({ ...style, text: '', break: 1 }));
        break;
      case 'link': {
        const link = safeUrl(t.href);
        const children = inlineRuns(t.tokens, { ...style, color: '0969DA', underline: {} });
        if (link) runs.push(new ExternalHyperlink({ link, children }));
        else runs.push(...children);
        break;
      }
      case 'image':
        runs.push(new TextRun({ ...style, text: `[image: ${t.text || t.href}]`, italics: true, color: '57606A' }));
        break;
      case 'html':
        break;
      case 'escape':
      case 'text':
      default:
        if (t.tokens && t.tokens.length) runs.push(...inlineRuns(t.tokens, style));
        else runs.push(new TextRun({ ...style, text: decode(t.text ?? t.raw ?? '') }));
    }
  }
  return runs;
}

// ---- Blocks ----
function convertBlocks(tokens, ctx, opts = {}) {
  const out = [];
  for (const t of tokens) {
    switch (t.type) {
      case 'space':
      case 'html':
        break;

      case 'heading':
        out.push(new Paragraph({ heading: HEADINGS[Math.min(t.depth, 6) - 1], children: inlineRuns(t.tokens) }));
        break;

      case 'paragraph':
      case 'text':
        out.push(new Paragraph({
          children: inlineRuns(t.tokens || [{ type: 'text', text: t.text }]),
          indent: opts.indent,
          border: opts.border,
          ...(opts.list || {}),
        }));
        break;

      case 'code': {
        const lines = t.text.split('\n');
        out.push(new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: 'F6F8FA', color: 'auto' },
          spacing: { before: 80, after: 160, line: 260 },
          indent: opts.indent,
          border: {
            top: { style: BorderStyle.SINGLE, size: 4, color: 'D0D7DE', space: 4 },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D0D7DE', space: 4 },
            left: { style: BorderStyle.SINGLE, size: 4, color: 'D0D7DE', space: 4 },
            right: { style: BorderStyle.SINGLE, size: 4, color: 'D0D7DE', space: 4 },
          },
          children: lines.map((line, i) => new TextRun({ text: line, font: MONO, size: 19, break: i ? 1 : 0 })),
        }));
        break;
      }

      case 'blockquote':
        out.push(...convertBlocks(t.tokens, ctx, {
          indent: { left: 360 },
          border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'D0D7DE', space: 10 } },
        }));
        break;

      case 'list': {
        const level = opts.level ?? 0;
        const instance = t.ordered ? ++ctx.listInstance : 0;
        for (const item of t.items) {
          let first = true;
          for (const child of item.tokens) {
            if (child.type === 'checkbox') continue; // drawn as ☑ / ☐ below
            if (child.type === 'list') {
              out.push(...convertBlocks([child], ctx, { level: Math.min(level + 1, 8) }));
              continue;
            }
            const marker = first
              ? (t.ordered
                ? { numbering: { reference: 'ordered', level, instance } }
                : { bullet: { level } })
              : { indent: { left: 720 * (level + 1) } };
            const prefix = first && item.task ? [new TextRun({ text: item.checked ? '☑ ' : '☐ ' })] : [];
            const blocks = convertBlocks([child], ctx, { list: marker, level });
            if (prefix.length && blocks[0] instanceof Paragraph && (child.type === 'text' || child.type === 'paragraph')) {
              blocks[0] = new Paragraph({ children: [...prefix, ...inlineRuns(child.tokens || [])], ...marker });
            }
            out.push(...blocks);
            first = false;
          }
        }
        break;
      }

      case 'table': {
        const align = (a) => (a === 'center' ? AlignmentType.CENTER : a === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT);
        const cell = (c, i, header) => new TableCell({
          shading: header ? { type: ShadingType.CLEAR, fill: 'F6F8FA', color: 'auto' } : undefined,
          margins: { top: 60, bottom: 60, left: 100, right: 100 },
          children: [new Paragraph({
            alignment: align(t.align?.[i]),
            children: inlineRuns(c.tokens, header ? { bold: true } : {}),
          })],
        });
        const border = { style: BorderStyle.SINGLE, size: 4, color: 'D0D7DE' };
        out.push(new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
          rows: [
            new TableRow({ tableHeader: true, children: t.header.map((c, i) => cell(c, i, true)) }),
            ...t.rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, i, false)) })),
          ],
        }));
        out.push(new Paragraph({ children: [] }));
        break;
      }

      case 'hr':
        out.push(new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'D0D7DE', space: 1 } },
          children: [],
        }));
        break;

      default:
        if (t.tokens) out.push(new Paragraph({ children: inlineRuns(t.tokens) }));
        else if (t.text) out.push(new Paragraph({ children: [new TextRun(decode(t.text))] }));
    }
  }
  return out;
}

export async function toDocx(markdown, title) {
  const ctx = { listInstance: 0 };
  const children = convertBlocks(lex(markdown), ctx);
  if (!children.length) children.push(new Paragraph({ children: [] }));

  const doc = new Document({
    title,
    creator: 'markShift',
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { after: 140, line: 276 } } },
        heading1: { run: { size: 36, bold: true, color: '1F2328' }, paragraph: { spacing: { before: 360, after: 160 } } },
        heading2: { run: { size: 30, bold: true, color: '1F2328' }, paragraph: { spacing: { before: 320, after: 140 } } },
        heading3: { run: { size: 26, bold: true, color: '1F2328' }, paragraph: { spacing: { before: 280, after: 120 } } },
        heading4: { run: { size: 23, bold: true, color: '1F2328' } },
        heading5: { run: { size: 22, bold: true, color: '1F2328' } },
        heading6: { run: { size: 22, bold: true, color: '57606A' } },
      },
    },
    numbering: {
      config: [{
        reference: 'ordered',
        levels: Array.from({ length: 9 }, (_, level) => ({
          level,
          format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3],
          text: `%${level + 1}.`,
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
        })),
      }],
    },
    sections: [{ children }],
  });

  return Packer.toArrayBuffer(doc);
}
