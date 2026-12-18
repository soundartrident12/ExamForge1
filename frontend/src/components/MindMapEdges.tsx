"use client";

/**
 * Custom edge with smooth Bezier curve and centered label
 * Uses the built-in path with custom styling
 */
export function MindMapCustomEdge({ data, path, markerEnd, ..._props }: { data?: { label?: string }; path: string; markerEnd?: string; [key: string]: unknown }) {
  const { label } = data || {};
  
  // Custom marker end for the arrow
  const markerEndRef = "url(#mindmap-arrow)";

  return (
    <g>
      <defs>
        <marker
          id="mindmap-arrow"
          markerWidth={8}
          markerHeight={8}
          refX={6}
          refY={4}
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path d="M0,0 L0,8 L8,4 Z" fill="#A8B0BA" />
        </marker>
      </defs>
      <path
        d={path}
        markerEnd={markerEndRef}
        style={{
          stroke: "#A8B0BA",
          strokeWidth: 1.2,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          pointerEvents: "none",
          fill: "none",
        }}
      />
      
      {label && path && (
        <EdgeLabel 
          path={path} 
          label={label} 
          offset={0.5} 
        />
      )}
    </g>
  );
}

/**
 * Label positioned along the edge path
 */
function EdgeLabel({ 
  path, 
  label, 
  offset = 0.5 
}: { 
  path: string; 
  label: string; 
  offset?: number; 
}) {
  const pathData = parseBezierPath(path);
  
  if (!pathData) return null;
  
  const { x, y, angle } = getPointOnBezier(pathData, offset);
  
  return (
    <g transform={`translate(${x}, ${y - 8}) rotate(${angle})`}>
      <rect
        x={-label.length * 3.5}
        y={-16}
        width={label.length * 7}
        height={20}
        fill="#FAFBFC"
        rx={4}
        pointerEvents="none"
      />
      <text
        x={0}
        y={0}
        textAnchor="middle"
        dominantBaseline="central"
        style={{
          fontSize: "12px",
          fontWeight: 400,
          fill: "#374151",
          pointerEvents: "none",
          userSelect: "none",
          whiteSpace: "nowrap",
        }}
      >
        {label}
      </text>
    </g>
  );
}

/**
 * Parse Bezier path string into points
 */
function parseBezierPath(path: string): { 
  x1: number; y1: number; 
  cx1: number; cy1: number; 
  cx2: number; cy2: number; 
  x2: number; y2: number; 
} | null {
  const match = path.match(/M\s+([\d.-]+)\s+([\d.-]+)\s+C\s+([\d.-]+)\s+([\d.-]+)\s*,?\s*([\d.-]+)\s+([\d.-]+)\s*,?\s*([\d.-]+)\s+([\d.-]+)/);
  
  if (!match) return null;
  
  return {
    x1: parseFloat(match[1]),
    y1: parseFloat(match[2]),
    cx1: parseFloat(match[3]),
    cy1: parseFloat(match[4]),
    cx2: parseFloat(match[5]),
    cy2: parseFloat(match[6]),
    x2: parseFloat(match[7]),
    y2: parseFloat(match[8]),
  };
}

/**
 * Get point and angle on Bezier curve at given t (0-1)
 */
function getPointOnBezier(
  points: { x1: number; y1: number; cx1: number; cy1: number; cx2: number; cy2: number; x2: number; y2: number },
  t: number
): { x: number; y: number; angle: number } {
  const { x1, y1, cx1, cy1, cx2, cy2, x2, y2 } = points;
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const mt3 = mt2 * mt;
  const t3 = t2 * t;
  
  const x = mt3 * x1 + 3 * mt2 * t * cx1 + 3 * mt * t2 * cx2 + t3 * x2;
  const y = mt3 * y1 + 3 * mt2 * t * cy1 + 3 * mt * t2 * cy2 + t3 * y2;
  
  const dx = 3 * mt2 * (cx1 - x1) + 6 * mt * t * (cx2 - cx1) + 3 * t2 * (x2 - cx2);
  const dy = 3 * mt2 * (cy1 - y1) + 6 * mt * t * (cy2 - cy1) + 3 * t2 * (y2 - cy2);
  
  const angle = Math.atan2(dy, dx) * (180 / Math.PI);
  
  return { x, y, angle };
}

// Export the utility functions for use in other components
export { parseBezierPath, getPointOnBezier };