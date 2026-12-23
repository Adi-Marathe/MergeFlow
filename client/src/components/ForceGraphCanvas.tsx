import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D from "react-force-graph-2d";
import type { ForceGraphMethods, GraphData, LinkObject, NodeObject } from "react-force-graph-2d";
import { LocateFixed } from "lucide-react";

type GraphNode = {
  id: string;
  path: string;
  group: string;
  importCount: number;
  dependentCount: number;
  pageRank: number;
};

type GraphLink = { source: string; target: string };
type GraphNodeObject = NodeObject<GraphNode>;
type GraphLinkObject = LinkObject<GraphNode, GraphLink>;

function endpointId(endpoint: string | number | GraphNodeObject): string {
  return typeof endpoint === "object" && endpoint !== null ? String(endpoint.id ?? "") : String(endpoint);
}

function useReducedMotionPreference() {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduceMotion;
}

export default function ForceGraphCanvas({
  data,
  width,
  height,
  changed,
  affected,
}: {
  data: { nodes: GraphNode[]; links: GraphLink[] };
  width: number;
  height: number;
  changed: Set<string>;
  affected: Set<string>;
}) {
  const graphRef = useRef<ForceGraphMethods<GraphNode, GraphLink> | undefined>(undefined);
  const didFitRef = useRef(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const reduceMotion = useReducedMotionPreference();
  const graphData: GraphData<GraphNode, GraphLink> = useMemo(() => ({
    nodes: data.nodes.map((node) => ({ ...node })),
    links: data.links.map((link) => ({ ...link })),
  }), [data]);

  const firstFocusId = changed.size
    ? data.nodes.find((node) => changed.has(node.path))?.id
    : [...data.nodes].sort((a, b) => (b.dependentCount + b.importCount) - (a.dependentCount + a.importCount))[0]?.id;

  useEffect(() => {
    setSelectedId(firstFocusId ?? null);
    setHoveredId(null);
    didFitRef.current = false;
  }, [firstFocusId, graphData]);

  const focusedId = hoveredId ?? selectedId ?? firstFocusId ?? null;
  const adjacentIds = useMemo(() => {
    const adjacent = new Set<string>(focusedId ? [focusedId] : []);
    if (!focusedId) return adjacent;
    for (const link of graphData.links) {
      const source = endpointId(link.source);
      const target = endpointId(link.target);
      if (source === focusedId) adjacent.add(target);
      if (target === focusedId) adjacent.add(source);
    }
    return adjacent;
  }, [focusedId, graphData]);
  const focusedNode = data.nodes.find((node) => node.id === focusedId);

  const drawNode = useCallback((node: GraphNodeObject, context: CanvasRenderingContext2D, scale: number) => {
    const id = String(node.id ?? node.path);
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    const isChanged = changed.has(node.path);
    const isAffected = affected.has(node.path);
    const isFocused = id === focusedId;
    const isAdjacent = adjacentIds.has(id);
    const isDimmed = Boolean(focusedId) && !isFocused && !isAdjacent;
    const isAnchor = isChanged || (!changed.size && id === selectedId);
    const degree = node.importCount + node.dependentCount;
    const radius = Math.min(6.2, 3 + Math.sqrt(degree) * 0.55);
    const pulse = isAnchor && !reduceMotion ? (Math.sin(Date.now() / 620) + 1) / 2 : 0;

    context.save();
    context.globalAlpha = isDimmed ? 0.2 : 1;

    if (isAnchor) {
      context.beginPath();
      context.arc(x, y, radius + 7 + pulse * 3, 0, Math.PI * 2);
      context.fillStyle = `rgba(255, 107, 91, ${0.035 + pulse * 0.055})`;
      context.fill();
      context.beginPath();
      context.arc(x, y, radius + 4 + pulse, 0, Math.PI * 2);
      context.strokeStyle = `rgba(255, 107, 91, ${0.2 + pulse * 0.22})`;
      context.lineWidth = 1 / scale;
      context.stroke();
    }

    context.beginPath();
    context.arc(x, y, radius + (isFocused ? 1.2 : 0), 0, Math.PI * 2);
    context.fillStyle = isChanged ? "#ff6b5b" : isFocused ? "#ffb4a9" : isAffected ? "#f4ede0" : "#7187ad";
    context.shadowBlur = isFocused || isAnchor ? 9 / scale : 0;
    context.shadowColor = "rgba(255, 107, 91, 0.8)";
    context.fill();
    context.shadowBlur = 0;

    if (isFocused || isChanged || isAdjacent || scale > 1.35) {
      const label = node.path.split("/").slice(-2).join("/");
      context.font = `${isFocused || isChanged ? 500 : 400} ${Math.max(7, (isFocused ? 9 : 8) / scale)}px "IBM Plex Mono", monospace`;
      context.textAlign = "left";
      context.textBaseline = "middle";
      context.fillStyle = isChanged ? "#f4ede0" : "rgba(244, 237, 224, 0.88)";
      context.fillText(label, x + radius + 5 / scale, y, 180 / scale);
    }
    context.restore();
  }, [adjacentIds, affected, changed, focusedId, reduceMotion, selectedId]);

  const paintPointerArea = useCallback((node: GraphNodeObject, color: string, context: CanvasRenderingContext2D, scale: number) => {
    context.fillStyle = color;
    context.beginPath();
    context.arc(node.x ?? 0, node.y ?? 0, 10 / scale, 0, Math.PI * 2);
    context.fill();
  }, []);

  const linkColor = useCallback((link: GraphLinkObject) => {
    const source = endpointId(link.source);
    const target = endpointId(link.target);
    if (changed.has(source) || changed.has(target)) return "rgba(255, 107, 91, 0.55)";
    const isRelated = source === focusedId || target === focusedId || (adjacentIds.has(source) && adjacentIds.has(target));
    return isRelated ? "rgba(244, 237, 224, 0.46)" : "rgba(139, 158, 190, 0.15)";
  }, [adjacentIds, changed, focusedId]);

  const handleNodeClick = useCallback((node: GraphNodeObject) => {
    const id = String(node.id ?? "");
    setSelectedId(id);
    setHoveredId(null);
    if (typeof node.x === "number" && typeof node.y === "number") graphRef.current?.centerAt(node.x, node.y, 420);
  }, []);

  const handleEngineStop = useCallback(() => {
    if (didFitRef.current) return;
    didFitRef.current = true;
    graphRef.current?.zoomToFit(520, 28);
  }, []);

  return <div className="graph-interactive" role="application" aria-label="Interactive repository dependency graph. Drag files to arrange them, scroll to zoom, and click a file to inspect its connections.">
    {focusedNode && <div className="graph-node-detail" aria-live="polite">
      <span>{focusedNode.group || "root"}</span>
      <strong title={focusedNode.path}>{focusedNode.path}</strong>
      <small>{focusedNode.importCount} imports · {focusedNode.dependentCount} dependents</small>
    </div>}
    <button className="graph-fit-button" type="button" aria-label="Fit the full graph" title="Fit the full graph" onClick={() => graphRef.current?.zoomToFit(480, 28)}><LocateFixed size={14} />Fit</button>
    <ForceGraph2D<GraphNode, GraphLink>
      ref={graphRef}
      graphData={graphData}
      width={width}
      height={height}
      backgroundColor="rgba(0, 0, 0, 0)"
      nodeId="id"
      nodeLabel={(node) => `${node.path} · ${node.importCount} imports · ${node.dependentCount} dependents`}
      nodeCanvasObject={drawNode}
      nodeCanvasObjectMode={() => "replace"}
      nodePointerAreaPaint={paintPointerArea}
      nodeVal={(node) => Math.max(1, node.importCount + node.dependentCount)}
      linkColor={linkColor}
      linkWidth={(link) => changed.has(endpointId(link.source)) || changed.has(endpointId(link.target)) ? 1.15 : 0.75}
      linkDirectionalParticles={(link) => {
        if (reduceMotion) return 0;
        return focusedId && adjacentIds.has(endpointId(link.source)) && adjacentIds.has(endpointId(link.target)) ? 1 : 0;
      }}
      linkDirectionalParticleColor={(link) => changed.has(endpointId(link.source)) || changed.has(endpointId(link.target)) ? "#ff6b5b" : "#d8d4cb"}
      linkDirectionalParticleWidth={1.6}
      linkDirectionalParticleSpeed={0.0032}
      onNodeHover={(node) => setHoveredId(node?.id == null ? null : String(node.id))}
      onNodeClick={handleNodeClick}
      onEngineStop={handleEngineStop}
      cooldownTicks={reduceMotion ? 56 : 112}
      warmupTicks={reduceMotion ? 0 : 18}
      d3AlphaDecay={reduceMotion ? 0.1 : 0.06}
      d3VelocityDecay={0.36}
      minZoom={0.5}
      maxZoom={4}
      autoPauseRedraw={reduceMotion}
      enableNodeDrag
      enableZoomInteraction
      enablePanInteraction
    />
  </div>;
}
