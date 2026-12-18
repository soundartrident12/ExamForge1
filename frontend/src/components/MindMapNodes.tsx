"use client";

import { cn } from "@/lib/utils";

export interface MindMapNodeData {
  label: string;
  type: "unit" | "topic" | "subtopic";
  unitNumber?: number | null;
  branchColor?: { bg: string; border: string };
  isRoot?: boolean;
  collapsed?: boolean;
  childrenCount?: number;
  onExpandCollapse?: () => void;
  onAddChild?: () => void;
  onDelete?: () => void;
  onSelect?: () => void;
  branchIndex?: number;
}

/**
 * Get the appropriate color scheme for a branch index
 */
function getBranchColors(index: number) {
  const colors = [
    { bg: "#FEE2E2", border: "#F87171", iconBg: "#FECACA" }, // Red
    { bg: "#FFEDD5", border: "#F59E0B", iconBg: "#FED7AA" }, // Orange
    { bg: "#FEF9C3", border: "#EAB308", iconBg: "#FEF08A" }, // Yellow
    { bg: "#ECFCCB", border: "#A3D900", iconBg: "#D9F99D" }, // Green
    { bg: "#DCFCE7", border: "#4ADE80", iconBg: "#BBF7D0" }, // Emerald
    { bg: "#CFFAFE", border: "#22D3EE", iconBg: "#A5F3FC" }, // Cyan
    { bg: "#DBEAFE", border: "#60A5FA", iconBg: "#BFDBFE" }, // Blue
    { bg: "#F3E8FF", border: "#C084FC", iconBg: "#E9D5FF" }, // Purple
  ];
  return colors[index % colors.length];
}

/**
 * Render a node using the built-in 'default' type with custom styling
 * This component is used as a wrapper for the default node type
 */
export function MindMapDefaultNode({ data, selected }: { data: MindMapNodeData; selected: boolean }) {
  const { label, type, branchColor, isRoot, collapsed, childrenCount = 0, onExpandCollapse, onAddChild, onDelete, onSelect, branchIndex = 0 } = data;
  
  const colors = branchColor || getBranchColors(branchIndex || 0);
  const isRootNode = isRoot || type === "unit";
  
  if (isRootNode) {
    // Root node - Circular with green styling
    const style: React.CSSProperties = {
      width: "160px",
      height: "160px",
      minWidth: "140px",
      minHeight: "140px",
      borderRadius: "50%",
      backgroundColor: "#ECFCCB",
      border: "1.5px solid #A3D900",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "12px",
      textAlign: "center",
      boxShadow: selected ? "0 0 0 2px #A3D900, 0 4px 12px rgba(0,0,0,0.08)" : "0 2px 8px rgba(0,0,0,0.06)",
      transition: "all 0.2s ease",
      cursor: "grab",
    };

    return (
      <div style={style} className="select-none" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
        <div className="flex-1 overflow-hidden">
          <span className="block text-[15px] font-semibold text-[#1F2937] leading-snug whitespace-normal break-words">
            {label}
          </span>
        </div>
      </div>
    );
  }
  
  // Branch/Subtopic nodes
  const bgColor = colors.bg || "#DBEAFE";
  const borderColor = colors.border || "#60A5FA";
  
  const style: React.CSSProperties = {
    backgroundColor: bgColor,
    border: `1.5px solid ${borderColor}`,
    borderRadius: isRootNode ? "8px" : "7px",
    padding: isRootNode ? "9px 14px" : "8px 12px",
    minWidth: isRootNode ? "120px" : "100px",
    maxWidth: isRootNode ? "240px" : "200px",
    boxShadow: selected ? `0 0 0 2px ${borderColor}, 0 4px 12px rgba(0,0,0,0.08)` : "0 2px 6px rgba(0,0,0,0.05)",
    transition: "all 0.2s ease",
    cursor: "grab",
    display: "flex",
    flexDirection: "column",
    gap: isRootNode ? "6px" : "5px",
  };

  return (
    <div style={style} className="select-none" onClick={(e: React.MouseEvent) => { e.stopPropagation(); onSelect?.(); }}>
      <div className="flex items-center gap-2">
        <span className="text-[14px] font-medium text-[#1F2937] leading-snug whitespace-normal break-words flex-1 min-w-0">
          {label}
        </span>
      </div>
      
      {(childrenCount > 0) && (
        <div className="flex items-center gap-2 pt-1 border-t border-black/5">
          <button
            type="button"
            onClick={(e: React.MouseEvent) => { e.stopPropagation(); onExpandCollapse?.(); }}
            className={cn(
              "flex items-center gap-1 text-[11px] text-[#374151] hover:text-[#1F2937] px-2 py-1 rounded transition",
              !isRootNode && "text-[10px] px-1.5 py-0.5"
            )}
            aria-label={collapsed ? "Expand" : "Collapse"}
          >
            {collapsed ? (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 18l6-6-6-6" />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 6l6 6-6 6" />
              </svg>
            )}
            <span>{childrenCount} branch{childrenCount !== 1 ? "es" : ""}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export interface MindMapNodeData {
  label: string;
  type: "unit" | "topic" | "subtopic";
  unitNumber?: number | null;
  branchColor?: { bg: string; border: string };
  isRoot?: boolean;
  collapsed?: boolean;
  childrenCount?: number;
  onExpandCollapse?: () => void;
  onAddChild?: () => void;
  onDelete?: () => void;
  onSelect?: () => void;
}