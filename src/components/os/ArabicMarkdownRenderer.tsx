import React, { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';

function isSafeHttpLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSafeImageSrc(src: string): boolean {
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(src)) return true;
  return isSafeHttpLink(src);
}

function renderInline(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  // Tokenize Markdown links, images, bold, italic, and inline code safely without HTML injection
  const tokenRegex =
    /(!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }

    if (match[2] !== undefined && match[3] !== undefined) {
      const alt = match[2];
      const src = match[3].trim();
      if (isSafeImageSrc(src)) {
        parts.push(
          <img
            key={`img-${keyIdx++}`}
            src={src}
            alt={alt || 'صورة مرجعية'}
            className="my-2 max-h-60 rounded border border-slate-700 object-contain"
            loading="lazy"
          />,
        );
      } else {
        parts.push(`[صورة غير صالحة: ${alt}]`);
      }
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const label = match[4];
      const href = match[5].trim();
      if (isSafeHttpLink(href)) {
        parts.push(
          <a
            key={`lnk-${keyIdx++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
          >
            <span>{label}</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>,
        );
      } else {
        parts.push(label);
      }
    } else if (match[6] !== undefined) {
      parts.push(
        <strong key={`bld-${keyIdx++}`} className="font-semibold text-white">
          {match[6]}
        </strong>,
      );
    } else if (match[7] !== undefined) {
      parts.push(
        <em key={`it-${keyIdx++}`} className="italic text-slate-300">
          {match[7]}
        </em>,
      );
    } else if (match[8] !== undefined) {
      parts.push(
        <code
          key={`cd-${keyIdx++}`}
          dir="ltr"
          className="px-1.5 py-0.5 mx-0.5 bg-[#0f172a] border border-slate-700/80 rounded font-mono text-[12px] text-cyan-200"
        >
          {match[8]}
        </code>,
      );
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  return (
    <div className="my-2.5 rounded-md border border-slate-700/90 bg-[#050811] overflow-hidden" dir="ltr">
      <div className="px-3 py-1.5 bg-[#0b101d] border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-400 font-mono">
        <span>{language || 'code'}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
          className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
};

interface ArabicMarkdownRendererProps {
  content: string;
}

export const ArabicMarkdownRenderer: React.FC<ArabicMarkdownRendererProps> = ({ content }) => {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(<CodeBlock key={`blk-${blockKey++}`} language={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Markdown Table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|/.test(lines[i + 1].trim())) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim());

      const headers = parseRow(trimmed);
      i += 2; // Skip separator row
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${blockKey++}`} className="my-2.5 overflow-x-auto rounded border border-slate-800 bg-[#050811]">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#0b101d] border-b border-slate-800 text-cyan-300">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="py-2 px-3 font-semibold">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-800/30">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="py-2 px-3 align-top">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${blockKey++}`} className="text-sm font-bold text-cyan-300 mt-3 mb-1">
          {renderInline(trimmed.slice(4))}
        </h3>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${blockKey++}`} className="text-base font-bold text-white mt-3.5 mb-1.5">
          {renderInline(trimmed.slice(3))}
        </h2>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h1 key={`h1-${blockKey++}`} className="text-lg font-bold text-white mt-3.5 mb-1.5">
          {renderInline(trimmed.slice(2))}
        </h1>,
      );
      i += 1;
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${blockKey++}`} className="my-1.5 pr-4 space-y-1 list-disc text-slate-200">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list (handles optional indented sub-lines attached to the item)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: Array<{ main: string; sub: string[] }> = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (/^\d+\.\s+/.test(cur)) {
          items.push({ main: cur.replace(/^\d+\.\s+/, ''), sub: [] });
          i += 1;
        } else if (items.length > 0 && /^\s{2,}[-*]?\s*/.test(lines[i]) && cur.length > 0) {
          items[items.length - 1].sub.push(cur.replace(/^[-*]\s+/, ''));
          i += 1;
        } else {
          break;
        }
      }
      blocks.push(
        <ol key={`ol-${blockKey++}`} className="my-1.5 pr-5 space-y-1.5 list-decimal text-slate-200">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              <div>{renderInline(item.main)}</div>
              {item.sub.map((s, sIdx) => (
                <div key={sIdx} className="text-xs text-slate-400 mt-0.5 pr-2">
                  {renderInline(s)}
                </div>
              ))}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    if (trimmed === '') {
      i += 1;
      continue;
    }

    blocks.push(
      <p key={`p-${blockKey++}`} className="leading-relaxed text-slate-100 my-1">
        {renderInline(trimmed)}
      </p>,
    );
    i += 1;
  }

  return <div className="text-sm space-y-1">{blocks}</div>;
};
