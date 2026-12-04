import React from 'react';
import type { SanitizedSvgData, SanitizedSvgNode } from '../../types/icons';

const ATTR_TO_REACT: Record<string, string> = {
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
  'clip-rule': 'clipRule',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-opacity': 'strokeOpacity',
};

function renderNode(
  node: SanitizedSvgNode,
  key: string,
  overrideStrokeWidth?: number,
): React.ReactElement {
  const reactProps: Record<string, unknown> = { key };
  let hasStroke = false;

  for (const [attrKey, attrVal] of Object.entries(node.attrs)) {
    const mappedKey = ATTR_TO_REACT[attrKey] ?? attrKey;
    if (attrKey === 'stroke' && attrVal !== 'none') {
      hasStroke = true;
    }
    reactProps[mappedKey] = attrVal;
  }

  if (
    overrideStrokeWidth !== undefined &&
    (hasStroke || reactProps.strokeWidth !== undefined)
  ) {
    reactProps.strokeWidth = overrideStrokeWidth;
  }

  const children = node.children?.map((child, idx) =>
    renderNode(child, `${key}-${idx}`, overrideStrokeWidth),
  );

  return React.createElement(node.tag, reactProps, children);
}

export interface SvgAstRendererProps {
  data: SanitizedSvgData;
  width: number | string;
  height: number | string;
  strokeWidthOverride?: number;
  className?: string;
  style?: React.CSSProperties;
  'aria-label'?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
  role?: string;
  svgRef?: React.Ref<SVGSVGElement>;
}

export const SvgAstRenderer = React.memo(function SvgAstRenderer({
  data,
  width,
  height,
  strokeWidthOverride,
  className,
  style,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  role,
  svgRef,
}: SvgAstRendererProps) {
  const computedAriaHidden = ariaLabel ? undefined : ariaHidden ?? true;
  const computedRole = ariaLabel ? role ?? 'img' : role;

  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={data.viewBox || '0 0 24 24'}
      width={width}
      height={height}
      fill="none"
      className={className}
      style={style}
      aria-label={ariaLabel}
      aria-hidden={computedAriaHidden}
      role={computedRole}
    >
      {data.nodes.map((node, idx) => renderNode(node, `n-${idx}`, strokeWidthOverride))}
    </svg>
  );
});
