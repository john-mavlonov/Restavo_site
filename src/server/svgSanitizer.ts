import type { SanitizedSvgData, SanitizedSvgNode } from '../types/icons.ts';

const MAX_SVG_BYTES = 32_768; // 32 KB limit for custom uploaded SVGs
const MAX_NODE_COUNT = 160;
const MAX_NESTING_DEPTH = 12;

const ALLOWED_TAGS = new Set<SanitizedSvgNode['tag']>([
  'path',
  'circle',
  'rect',
  'line',
  'polyline',
  'polygon',
  'ellipse',
  'g',
]);

const ALLOWED_ATTRS = new Set([
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'width',
  'height',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'transform',
]);

const FORBIDDEN_PATTERNS: { pattern: RegExp; reason: string }[] = [
  { pattern: /<!doctype/i, reason: 'Запрещены объявления DTD (<!DOCTYPE>).' },
  { pattern: /<!entity/i, reason: 'Запрещены внешние XML-сущности (<!ENTITY>).' },
  { pattern: /<\s*script\b/i, reason: 'Запрещены элементы <script>.' },
  { pattern: /<\s*foreignobject\b/i, reason: 'Запрещены элементы <foreignObject>.' },
  { pattern: /<\s*(iframe|object|embed|audio|video|image|use|a|meta|link)\b/i, reason: 'Запрещены внешние или исполняемые теги внутри SVG.' },
  { pattern: /\bon[a-z]+\s*=/i, reason: 'Запрещены обработчики событий (on*).' },
  { pattern: /javascript\s*:/i, reason: 'Запрещены javascript: ссылки.' },
  { pattern: /vbscript\s*:/i, reason: 'Запрещены vbscript: ссылки.' },
  { pattern: /data\s*:\s*text\/html/i, reason: 'Запрещены data:text/html URI.' },
  { pattern: /expression\s*\(/i, reason: 'Запрещены опасные CSS-выражения.' },
  { pattern: /@import/i, reason: 'Запрещены внешние CSS @import.' },
  { pattern: /url\s*\(\s*['"]?\s*(https?:|\/\/|data:)/i, reason: 'Запрещены внешние URL-ресурсы внутри SVG.' },
  { pattern: /(?:xlink:)?href\s*=\s*['"]\s*(https?:|\/\/|javascript:|data:)/i, reason: 'Запрещены внешние href-ссылки.' },
];

const SAFE_TRANSFORM_RE =
  /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+0-9.,eE\s]+\)\s*)+$/;

const SAFE_COLOR_RE =
  /^(?:none|currentColor|transparent|inherit|#[0-9a-fA-F]{3,8}|rgba?\(\s*[0-9.,%\s]+\)|hsla?\(\s*[0-9.,%\s]+\)|[a-zA-Z]{3,20})$/;

const SAFE_NUM_RE = /^[-+]?[0-9]*\.?[0-9]+(?:e[-+]?[0-9]+)?(?:%|px)?$/i;

function isSafeAttrValue(name: string, value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 8000) return false;
  if (/url\s*\(|javascript:|expression\s*\(/i.test(v)) return false;

  if (name === 'transform') return SAFE_TRANSFORM_RE.test(v);
  if (name === 'fill' || name === 'stroke') return SAFE_COLOR_RE.test(v);
  if (name === 'd') return /^[MmZzLlHhVvCcSsQqTtAa0-9.,eE+\-\s]+$/.test(v);
  if (name === 'points') return /^[0-9.,eE+\-\s]+$/.test(v);
  if (name === 'fill-rule' || name === 'clip-rule') return v === 'evenodd' || v === 'nonzero';
  if (name === 'stroke-linecap') return v === 'butt' || v === 'round' || v === 'square';
  if (name === 'stroke-linejoin') return v === 'miter' || v === 'round' || v === 'bevel';
  if (name === 'stroke-dasharray') return v === 'none' || /^[0-9.,\s]+$/.test(v);
  return SAFE_NUM_RE.test(v);
}

function parseAttributes(attrString: string, adaptColor: boolean): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(attrString)) !== null) {
    const rawKey = match[1].toLowerCase();
    const rawVal = (match[2] ?? match[3] ?? '').trim();
    if (!ALLOWED_ATTRS.has(rawKey)) continue;
    if (!isSafeAttrValue(rawKey, rawVal)) continue;

    let finalVal = rawVal;
    if (
      adaptColor &&
      (rawKey === 'fill' || rawKey === 'stroke') &&
      rawVal !== 'none' &&
      rawVal !== 'transparent' &&
      rawVal !== 'currentColor'
    ) {
      finalVal = 'currentColor';
    }
    attrs[rawKey] = finalVal;
  }
  return attrs;
}

/**
 * Parses safe SVG inner markup into a whitelisted AST tree (SanitizedSvgNode[]).
 * Never allows scripts, event handlers, foreignObject, style tags, or arbitrary HTML.
 */
function parseSvgNodes(
  innerXml: string,
  adaptColor: boolean,
): { nodes: SanitizedSvgNode[]; count: number } {
  // Strip XML comments & <title>/<desc>/<defs>/<metadata> safely
  const cleaned = innerXml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*(title|desc|metadata|defs|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');

  const tokenRe = /<\s*(\/)?\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*?)(\/)?\s*>/g;
  const root: SanitizedSvgNode[] = [];
  const stack: { tag: string; node: SanitizedSvgNode | null }[] = [];
  let nodeCount = 0;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(cleaned)) !== null) {
    const isClosing = Boolean(m[1]);
    const tagName = m[2].toLowerCase();
    const attrPart = m[3] ?? '';
    const isSelfClosing = Boolean(m[4]);

    if (isClosing) {
      while (stack.length > 0) {
        const top = stack.pop();
        if (top && top.tag === tagName) break;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tagName as SanitizedSvgNode['tag'])) {
      if (!isSelfClosing) {
        stack.push({ tag: tagName, node: null });
      }
      continue;
    }

    nodeCount += 1;
    if (nodeCount > MAX_NODE_COUNT) {
      throw new Error(`SVG слишком сложный: превышен лимит в ${MAX_NODE_COUNT} векторных элементов.`);
    }
    if (stack.length >= MAX_NESTING_DEPTH) {
      throw new Error(`Превышена допустимая глубина вложенности SVG (${MAX_NESTING_DEPTH}).`);
    }

    const node: SanitizedSvgNode = {
      tag: tagName as SanitizedSvgNode['tag'],
      attrs: parseAttributes(attrPart, adaptColor),
    };

    const parent = [...stack].reverse().find((s) => s.node !== null)?.node;
    if (parent) {
      if (!parent.children) parent.children = [];
      parent.children.push(node);
    } else {
      root.push(node);
    }

    if (!isSelfClosing) {
      stack.push({ tag: tagName, node });
    }
  }

  return { nodes: root, count: nodeCount };
}

function serializeNodes(nodes: SanitizedSvgNode[]): string {
  return nodes
    .map((n) => {
      const attrsStr = Object.entries(n.attrs)
        .map(([k, v]) => ` ${k}="${v.replace(/"/g, '&quot;')}"`)
        .join('');
      if (n.children && n.children.length > 0) {
        return `<${n.tag}${attrsStr}>${serializeNodes(n.children)}</${n.tag}>`;
      }
      return `<${n.tag}${attrsStr}/>`;
    })
    .join('');
}

export function serializeSanitizedSvg(data: SanitizedSvgData): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${data.viewBox}" width="${data.width}" height="${data.height}">${serializeNodes(data.nodes)}</svg>`;
}

/**
 * Converts a trusted local Iconify icon body + dimensions into a safe SanitizedSvgData AST
 * so the frontend never uses dangerouslySetInnerHTML.
 */
export function parseIconifyBodyToAst(
  body: string,
  width = 24,
  height = 24,
  left = 0,
  top = 0,
): SanitizedSvgData {
  const { nodes } = parseSvgNodes(body, false);
  return {
    viewBox: `${left} ${top} ${width} ${height}`,
    width,
    height,
    nodes,
  };
}

/**
 * Strictly validates and sanitizes a user-supplied custom SVG document on the server.
 */
export function sanitizeCustomSvg(
  rawSvg: string,
  options: { adaptColor?: boolean } = {},
): {
  ok: true;
  svgData: SanitizedSvgData;
  rawSanitizedSvg: string;
  byteSize: number;
} | {
  ok: false;
  error: string;
} {
  if (typeof rawSvg !== 'string' || !rawSvg.trim()) {
    return { ok: false, error: 'Пустой SVG-файл или пустой код.' };
  }

  const trimmed = rawSvg.trim();
  const byteSize = Buffer.byteLength(trimmed, 'utf8');
  if (byteSize > MAX_SVG_BYTES) {
    return { ok: false, error: `Размер SVG (${Math.round(byteSize / 1024)} КБ) превышает лимит 32 КБ.` };
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { ok: false, error: `Небезопасный SVG: ${rule.reason}` };
    }
  }

  const svgOpenMatch = trimmed.match(/<\s*svg\b([^>]*)>/i);
  const svgCloseIdx = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (!svgOpenMatch || svgCloseIdx === -1) {
    return { ok: false, error: 'Код должен содержать корректный корневой тег <svg>...</svg>.' };
  }

  const rootAttrs = svgOpenMatch[1] ?? '';
  const openEnd = (svgOpenMatch.index ?? 0) + svgOpenMatch[0].length;
  const inner = trimmed.slice(openEnd, svgCloseIdx);

  const viewBoxMatch = rootAttrs.match(/viewBox\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  const widthMatch = rootAttrs.match(/\bwidth\s*=\s*(?:"([0-9.]+)(?:px)?"|'([0-9.]+)(?:px)?')/i);
  const heightMatch = rootAttrs.match(/\bheight\s*=\s*(?:"([0-9.]+)(?:px)?"|'([0-9.]+)(?:px)?')/i);

  let width = Number(widthMatch?.[1] ?? widthMatch?.[2] ?? 24) || 24;
  let height = Number(heightMatch?.[1] ?? heightMatch?.[2] ?? 24) || 24;
  let viewBox = `0 0 ${width} ${height}`;

  const rawVb = (viewBoxMatch?.[1] ?? viewBoxMatch?.[2] ?? '').trim();
  if (rawVb) {
    const parts = rawVb.split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
      viewBox = `${parts[0]} ${parts[1]} ${parts[2]} ${parts[3]}`;
      width = parts[2];
      height = parts[3];
    }
  }

  // Carry over root fill/stroke if specified on <svg>
  const rootPresentation = parseAttributes(rootAttrs, Boolean(options.adaptColor));
  try {
    const { nodes } = parseSvgNodes(inner, Boolean(options.adaptColor));
    if (nodes.length === 0) {
      return { ok: false, error: 'Внутри SVG не найдено поддерживаемых векторных фигур (path, circle, rect и др.).' };
    }

    const wrappedNodes: SanitizedSvgNode[] =
      rootPresentation.fill || rootPresentation.stroke || rootPresentation['stroke-width']
        ? [
            {
              tag: 'g',
              attrs: {
                ...(rootPresentation.fill ? { fill: rootPresentation.fill } : {}),
                ...(rootPresentation.stroke ? { stroke: rootPresentation.stroke } : {}),
                ...(rootPresentation['stroke-width']
                  ? { 'stroke-width': rootPresentation['stroke-width'] }
                  : {}),
                ...(rootPresentation['stroke-linecap']
                  ? { 'stroke-linecap': rootPresentation['stroke-linecap'] }
                  : {}),
                ...(rootPresentation['stroke-linejoin']
                  ? { 'stroke-linejoin': rootPresentation['stroke-linejoin'] }
                  : {}),
              },
              children: nodes,
            },
          ]
        : nodes;

    const svgData: SanitizedSvgData = {
      viewBox,
      width,
      height,
      nodes: wrappedNodes,
    };
    const rawSanitizedSvg = serializeSanitizedSvg(svgData);
    return {
      ok: true,
      svgData,
      rawSanitizedSvg,
      byteSize: Buffer.byteLength(rawSanitizedSvg, 'utf8'),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Ошибка разбора SVG.',
    };
  }
}
