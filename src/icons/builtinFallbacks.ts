import type { IconSemanticId, SanitizedSvgData } from '../types/icons';

function mkStroke(paths: string[]): SanitizedSvgData {
  return {
    viewBox: '0 0 24 24',
    width: 24,
    height: 24,
    nodes: paths.map((d) => ({
      tag: 'path',
      attrs: {
        d,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.8',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      },
    })),
  };
}

/**
 * Guaranteed built-in fallback SVG map (Level 7 of IconResolver).
 * Ensures icons render immediately on initial paint even before network bundle loads,
 * and never break if a collection or custom SVG is missing.
 */
export const BUILTIN_FALLBACK_ICONS: Partial<Record<IconSemanticId, SanitizedSvgData>> = {
  home: mkStroke(['M3 10.5L12 3l9 7.5', 'M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5']),
  menu: mkStroke(['M4 6h16', 'M4 12h16', 'M4 18h16']),
  shop: mkStroke(['M3 9l1.5-5h15L21 9', 'M4 9v11h16V9', 'M9 20v-6h6v6']),
  cart: mkStroke(['M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.6a1 1 0 0 0 1-.8L21 7H6', 'M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', 'M18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z']),
  bag: mkStroke(['M6 7h12l1 13H5L6 7z', 'M9 7V5a3 3 0 0 1 6 0v2']),
  profile: mkStroke(['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 20a8 8 0 0 1 16 0']),
  favorites: mkStroke(['M12 20.5s-7.5-4.8-9.2-9.1C1.7 8.4 3.6 5 6.8 5c2 0 3.5 1.1 5.2 3 1.7-1.9 3.2-3 5.2-3 3.2 0 5.1 3.4 4 6.4-1.7 4.3-9.2 9.1-9.2 9.1z']),
  search: mkStroke(['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35']),
  settings: mkStroke(['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z']),
  plus: mkStroke(['M12 5v14', 'M5 12h14']),
  minus: mkStroke(['M5 12h14']),
  closeMark: mkStroke(['M18 6L6 18', 'M6 6l12 12']),
  close: mkStroke(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M15 9l-6 6', 'M9 9l6 6']),
  check: mkStroke(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M8.5 12.5l2.5 2.5 4.5-5']),
  checkUnread: mkStroke(['M5 12.5l4.5 4.5L19 7.5']),
  warning: mkStroke(['M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'M12 9v4', 'M12 17h.01']),
  info: mkStroke(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01']),
  delivery: mkStroke(['M1 3h14v13H1z', 'M15 8h4l3 3v5h-7V8z', 'M5.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M18.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z']),
  location: mkStroke(['M12 21s-6-5.7-6-11a6 6 0 1 1 12 0c0 5.3-6 11-6 11z', 'M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z']),
  clock: mkStroke(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2']),
  alarm: mkStroke(['M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 9v4l2.5 1.5', 'M5 3L2 6', 'M22 6l-3-3']),
  sun: mkStroke(['M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 2v2', 'M12 20v2', 'M4.93 4.93l1.41 1.41', 'M17.66 17.66l1.41 1.41', 'M2 12h2', 'M20 12h2', 'M4.93 19.07l1.41-1.41', 'M17.66 6.34l1.41-1.41']),
  moon: mkStroke(['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z']),
  chevronDown: mkStroke(['M6 9l6 6 6-6']),
  chevronUp: mkStroke(['M18 15l-6-6-6 6']),
  chevronLeft: mkStroke(['M15 18l-6-6 6-6']),
  chevronRight: mkStroke(['M9 18l6-6-6-6']),
  arrowLeft: mkStroke(['M19 12H5', 'M12 19l-7-7 7-7']),
  arrowRight: mkStroke(['M5 12h14', 'M12 5l7 7-7 7']),
  discount: mkStroke(['M19 5L5 19', 'M8.5 8.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M15.5 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z']),
  coupon: mkStroke(['M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 1 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 1 0 0-4V7z', 'M9 9l6 6']),
  utensils: mkStroke(['M4 3v7a2 2 0 0 0 2 2h1v9', 'M7 3v7', 'M10 3v7a2 2 0 0 1-2 2', 'M16 3v18', 'M16 3c2.5 0 4 2 4 5.5S18.5 14 16 14']),
  plate: mkStroke(['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z']),
  calendar: mkStroke(['M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6z', 'M16 2v4', 'M8 2v4', 'M4 10h16']),
  tag: mkStroke(['M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V4a1 1 0 0 1 1-1h9l7.6 7.6a2 2 0 0 1 0 2.8z', 'M7.5 7.5h.01']),
  gift: mkStroke(['M20 12v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8', 'M2 7h20v5H2z', 'M12 21V7', 'M12 7H8.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7z', 'M12 7h3.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z']),
  star: mkStroke(['M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1L12 2z']),
  orders: mkStroke(['M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1H9V5z', 'M9 12h6', 'M9 16h4']),
  category: mkStroke(['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z']),
  delete: mkStroke(['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6', 'M10 11v6', 'M14 11v6']),
  loader: mkStroke(['M21 12a9 9 0 1 1-6.22-8.56']),
};

export const GENERIC_FALLBACK_SVG: SanitizedSvgData = mkStroke([
  'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
  'M12 8v4',
  'M12 16h.01',
]);

export function getBuiltinFallbackSvg(id: IconSemanticId): SanitizedSvgData {
  return BUILTIN_FALLBACK_ICONS[id] ?? GENERIC_FALLBACK_SVG;
}
