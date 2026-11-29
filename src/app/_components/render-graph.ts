import { MarkerType, type Node } from "@xyflow/react";
import type { Dependency } from "@/domain/model/scenario";
import type { RunResult } from "@/domain/simulation/run-simulation";
import { replayFocus, type indexTrail } from "./request-replay";

export function renderGraph(
  nodes: Node[],
  dependencies: Dependency[],
  selected: string,
  onGraph: RunResult["trace"][number] | undefined,
  trail: ReturnType<typeof indexTrail>,
  step: number,
) {
  const focus = onGraph ? replayFocus(onGraph) : undefined;
  return {
    nodes: nodes.map((node) => {
      const visited =
        onGraph && (trail.nodes.get(node.id) ?? Infinity) <= step;
      const state =
        node.id === focus?.nodeId
          ? " replay-node"
          : visited
            ? " replay-visited"
            : "";
      return {
        ...node,
        zIndex: 1,
        className: node.className + state,
        selected: node.id === selected,
      };
    }),
    edges: dependencies.map((item) => {
      const visited =
        onGraph &&
        (trail.edges.get(
          JSON.stringify([item.source, item.target]),
        ) ?? Infinity) <= step;
      const edge = focus?.edge;
      const moving = edge?.source === item.source && edge.target === item.target;
      const returning = moving && edge.returning;
      const selectedEdge = [
        item.id,
        item.source,
        item.target,
      ].includes(selected);
      const color = moving
        ? "#dba743"
        : visited
          ? "#3b9b8b"
          : !onGraph && selectedEdge
            ? "#8f80b5"
            : "#a19bad";
      const marker = {
        type: MarkerType.ArrowClosed,
        color,
        orient: "auto-start-reverse",
      };
      return {
        ...item,
        className: moving
          ? "replay-hop"
          : visited
            ? "replay-trail"
            : "",
        label: moving ? edge.label : undefined,
        labelStyle: { fill: "#182338", fontWeight: 700 },
        labelBgStyle: { fill: "#dba743" },
        style: {
          stroke: color,
          strokeWidth: moving
            ? 4
            : visited || selectedEdge
              ? 2.6
              : 1.8,
        },
        markerStart: returning ? marker : undefined,
        markerEnd: returning ? undefined : marker,
      };
    }),
  };
}
