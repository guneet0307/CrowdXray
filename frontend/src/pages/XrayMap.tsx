import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, MarkerType, ReactFlow, type Edge, type Node,
  useEdgesState, useNodesState, useReactFlow, ReactFlowProvider,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { RotateCcw, Network, Info, ChevronDown } from 'lucide-react';
import PageHeader from '@/components/navigation/PageHeader';
import EmptyState from '@/components/common/EmptyState';
import { useInvestigation } from '@/context/InvestigationContext';
import { formatDateTime } from '@/utils/format';
import {
  isBackendAnalysisResponse,
  type AnalysisResult,
  type EvidenceRecord,
  type GraphNode,
  type InvestigationResult,
} from '@/types/investigation';
import { graphEdges as demoGraphEdges, graphNodes as demoGraphNodes, nodeEvidence } from '@/data/mockData';
import { getProvenanceBadgeClass, getProvenanceLabel } from '@/utils/provenance';

const NODE_COLORS: Record<GraphNode['type'], { bg: string; border: string; text: string }> = {
  participant: { bg: '#111c38', border: '#38bdf8', text: '#7dd3fc' },
  cluster: { bg: '#2a1a4f', border: '#a78bfa', text: '#c4b5fd' },
  claim: { bg: '#3a2a10', border: '#f59e0b', text: '#fcd34d' },
  url: { bg: '#0d2a22', border: '#22c55e', text: '#86efac' },
};

const LEGEND = [
  { label: 'Participants', color: '#38bdf8' },
  { label: 'Similarity groups', color: '#a78bfa' },
  { label: 'Investment claims', color: '#f59e0b' },
  { label: 'Shared URLs', color: '#22c55e' },
];

type GraphRelationship = { source: string; target: string; label?: string };
type MessageEvidence = { sender: string; timestamp: string; content: string; claimExample?: boolean };
type NodeDetail = {
  type: string;
  connections: number;
  note: string;
  messages: MessageEvidence[];
  evidence: EvidenceRecord[];
};
type GraphModel = {
  graphNodes: GraphNode[];
  graphEdges: GraphRelationship[];
  details: Record<string, NodeDetail>;
  synthetic: boolean;
};

function encodedId(kind: string, value: string): string {
  return `${kind}:${encodeURIComponent(value)}`;
}

function buildSelectedGraph(result: AnalysisResult): GraphModel {
  const nodeMap = new Map<string, GraphNode>();
  const relationships: GraphRelationship[] = [];
  const details: Record<string, NodeDetail> = {};
  const participantId = (sender: string) => encodedId('participant', sender);
  const addNode = (node: GraphNode) => nodeMap.set(node.id, node);
  const addRelationship = (source: string, target: string, label?: string) => {
    if (source === target) return;
    if (!relationships.some((edge) => edge.source === source && edge.target === target)) {
      relationships.push({ source, target, label });
    }
  };

  const messages = result.messages ?? [];
  const evidenceForMessages = (associated: typeof messages) => {
    const ids = new Set(associated.map((message) => String(message.id)));
    return (result.evidence ?? []).filter((record) => ids.has(String(record.messageRef)));
  };
  const detail = (type: string, note: string, associated: MessageEvidence[], evidence: EvidenceRecord[] = [], connections = 0): NodeDetail => ({
    type,
    connections,
    note,
    messages: associated,
    evidence,
  });

  messages.forEach((message) => {
    const id = participantId(message.sender);
    addNode({ id, type: 'participant', label: message.sender });
  });

  // A message's clusterId explicitly associates that sender/message with a group.
  (result.similarityGroups ?? []).forEach((group) => {
    const id = encodedId('cluster', group.id);
    addNode({ id, type: 'cluster', label: group.label || `Similarity group ${group.id}` });
    const groupMessages = messages.filter((message) => message.clusterId === group.id);
    const messageSenders = groupMessages.map((message) => message.sender);
    const linkedSenders = new Set([...(group.senders ?? []), ...messageSenders]);
    linkedSenders.forEach((sender) => {
      const senderId = participantId(sender);
      addNode({ id: senderId, type: 'participant', label: sender });
      addRelationship(senderId, id, 'member of');
    });
    const displayedMessages = [
      ...(group.messages ?? []).map((message) => ({ sender: message.sender, timestamp: message.timestamp, content: message.content })),
      ...groupMessages.map((message) => ({ sender: message.sender, timestamp: message.timestamp, content: message.content })),
    ].filter((message, index, all) => all.findIndex((other) => other.sender === message.sender && other.timestamp === message.timestamp && other.content === message.content) === index);
    details[id] = detail('Similarity group', group.evidence || 'Similarity group record from the selected investigation.', displayedMessages, evidenceForMessages(groupMessages), linkedSenders.size);
  });

  (result.claims ?? []).forEach((claim) => {
    const id = encodedId('claim', claim.id);
    addNode({ id, type: 'claim', label: claim.claim });
    const senders = new Set(claim.senders ?? []);
    senders.forEach((sender) => {
      const senderId = participantId(sender);
      addNode({ id: senderId, type: 'participant', label: sender });
      addRelationship(senderId, id, 'listed in claim record');
    });
    details[id] = detail(
      'Investment claim',
      `${claim.occurrences} recorded occurrence${claim.occurrences === 1 ? '' : 's'}; sender associations are taken directly from this claim record.`,
      [],
      [],
      senders.size,
    );
    details[id].messages = claim.example ? [{
      sender: 'Claim-record example',
      timestamp: '',
      content: claim.example,
      claimExample: true,
    }] : [];
    if (claim.example) {
      details[id].note += ' The example is associated with the claim record; it is not necessarily a verbatim message or attributable to each listed sender.';
    }
  });

  (result.urls ?? []).forEach((url) => {
    const id = encodedId('url', url.id);
    addNode({ id, type: 'url', label: url.url });
    const senders = new Set(url.senders ?? []);
    senders.forEach((sender) => {
      const senderId = participantId(sender);
      addNode({ id: senderId, type: 'participant', label: sender });
      addRelationship(senderId, id, 'listed in URL record');
    });
    details[id] = detail(
      'Shared URL record',
      `${url.appearances} recorded appearance${url.appearances === 1 ? '' : 's'}; sender associations are taken directly from this URL record. ${url.note}`,
      [],
      [],
      senders.size,
    );
  });

  // Populate participant evidence only with that participant's own messages and
  // evidence records whose messageRef matches one of those message IDs.
  nodeMap.forEach((node) => {
    if (node.type !== 'participant') return;
    const sender = node.label;
    const ownMessages = messages.filter((message) => message.sender === sender);
    const linkedEvidence = evidenceForMessages(ownMessages);
    details[node.id] = detail(
      'Conversation participant',
      'Participant label is taken from selected-result records and is not a verified identity.',
      ownMessages.slice(0, 6).map((message) => ({ sender: message.sender, timestamp: message.timestamp, content: message.content })),
      linkedEvidence,
      relationships.filter((edge) => edge.source === node.id || edge.target === node.id).length,
    );
  });

  // Keep evidence records that are independently present as evidence nodes, but
  // do not create speculative links to claims, senders, groups, or URLs.
  return { graphNodes: Array.from(nodeMap.values()), graphEdges: relationships, details, synthetic: false };
}

function getGraphModel(result: InvestigationResult | null): GraphModel | null {
  if (!result) return null;
  if (!isBackendAnalysisResponse(result) && result.source === 'synthetic-demo') {
    return {
      graphNodes: demoGraphNodes,
      graphEdges: demoGraphEdges,
      details: Object.fromEntries(demoGraphNodes.map((node) => {
        const mock = nodeEvidence(node.id);
        return [node.id, { ...mock, evidence: [] }];
      })),
      synthetic: true,
    };
  }
  if (isBackendAnalysisResponse(result)) {
    if (!result.normalized) return null;
    return buildSelectedGraph({
      investigationId: result.filename,
      source: 'api',
      messages: result.normalized.messages,
      similarityGroups: result.normalized.similarityGroups,
      claims: result.normalized.claims,
      bursts: result.normalized.bursts,
      urls: result.normalized.urls,
    });
  }
  return buildSelectedGraph(result);
}

function makeLayout(model: GraphModel): { nodes: Node[]; edges: Edge[] } {
  const cols: Record<GraphNode['type'], GraphNode[]> = { participant: [], cluster: [], claim: [], url: [] };
  model.graphNodes.forEach((node) => cols[node.type].push(node));

  const columnOrder = (['participant', 'cluster', 'claim', 'url'] as const).filter(
    (type) => cols[type].length > 0,
  );
  const nodeWidth = 192;
  const subColGap = 228;
  const groupGap = 280;
  const yGap = 94;
  const maxRowsPerParticipantSubCol = 8;

  const columnSlices: Array<{ nodes: GraphNode[]; x: number }> = [];
  let cursorX = 0;

  columnOrder.forEach((type, colIdx) => {
    const items = cols[type];
    if (type === 'participant' && items.length > maxRowsPerParticipantSubCol) {
      const subColCount = Math.min(3, Math.ceil(items.length / maxRowsPerParticipantSubCol));
      const perSubCol = Math.ceil(items.length / subColCount);
      for (let sub = 0; sub < subColCount; sub += 1) {
        const slice = items.slice(sub * perSubCol, (sub + 1) * perSubCol);
        if (slice.length > 0) {
          columnSlices.push({ nodes: slice, x: cursorX });
          if (sub < subColCount - 1) cursorX += subColGap;
        }
      }
    } else {
      columnSlices.push({ nodes: items, x: cursorX });
    }
    if (colIdx < columnOrder.length - 1) cursorX += groupGap;
  });

  const maxRows = columnSlices.reduce((max, slice) => Math.max(max, slice.nodes.length), 1);
  const totalHeight = (maxRows - 1) * yGap;
  const positions = new Map<string, { x: number; y: number }>();

  columnSlices.forEach(({ nodes: sliceNodes, x }) => {
    const sliceHeight = (sliceNodes.length - 1) * yGap;
    const yOffset = Math.round((totalHeight - sliceHeight) / 2);
    sliceNodes.forEach((node, index) => {
      positions.set(node.id, { x, y: yOffset + index * yGap });
    });
  });

  const nodes: Node[] = model.graphNodes.map((node) => {
    const color = NODE_COLORS[node.type];
    return {
      id: node.id,
      position: positions.get(node.id) ?? { x: 0, y: 0 },
      data: { label: node.label },
      style: {
        background: color.bg,
        border: `1.5px solid ${color.border}`,
        borderRadius: 12,
        color: '#e2e8f0',
        fontSize: 11,
        fontFamily: 'Inter, sans-serif',
        lineHeight: 1.35,
        padding: 10,
        width: nodeWidth,
        wordBreak: 'break-word',
        boxShadow: '0 4px 14px -6px rgba(0,0,0,.6)',
      },
    };
  });

  const edges: Edge[] = model.graphEdges.map((edge, index) => ({
    id: `edge-${index}-${edge.source}-${edge.target}`,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    labelStyle: { fill: '#cbd5e1', fontSize: 10, fontWeight: 500 },
    labelShowBg: true,
    labelBgStyle: { fill: '#0d1730', fillOpacity: 0.96, stroke: '#24375f', strokeWidth: 1 },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 6,
    style: { stroke: '#24375f', strokeWidth: 1.6 },
    markerEnd: { type: MarkerType.ArrowClosed, color: '#24375f' },
  }));

  return { nodes, edges };
}

function XrayMapInner() {
  const { investigation } = useInvestigation();
  const model = useMemo(() => getGraphModel(investigation), [investigation]);
  const initial = useMemo(() => model ? makeLayout(model) : { nodes: [], edges: [] }, [model]);
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initial.edges);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [legendOpen, setLegendOpen] = useState(true);
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const { fitView } = useReactFlow();

  const fitGraphToCanvas = useCallback((duration = 250) => {
    if (!initial.nodes.length) return;
    window.requestAnimationFrame(() => {
      fitView({ padding: 0.16, duration });
    });
  }, [fitView, initial.nodes.length]);

  useEffect(() => {
    setNodes(initial.nodes);
    setEdges(initial.edges);
    setSelectedId(null);
    if (initial.nodes.length) {
      const timer = window.setTimeout(() => fitGraphToCanvas(300), 60);
      return () => window.clearTimeout(timer);
    }
  }, [initial, setNodes, setEdges, fitGraphToCanvas]);

  useEffect(() => {
    const container = canvasWrapperRef.current;
    if (!container || typeof ResizeObserver === 'undefined' || !initial.nodes.length) return;
    const observer = new ResizeObserver(() => {
      fitGraphToCanvas(0);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [fitGraphToCanvas, initial.nodes.length]);

  const resetView = useCallback(() => {
    setNodes(initial.nodes);
    setEdges(initial.edges);
    setSelectedId(null);
    if (initial.nodes.length) {
      window.setTimeout(() => fitGraphToCanvas(350), 40);
    }
  }, [initial, setNodes, setEdges, fitGraphToCanvas]);

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    setSelectedId(node.id);
    setEdges((current) => current.map((edge) => {
      const connected = edge.source === node.id || edge.target === node.id;
      return {
        ...edge,
        animated: connected,
        style: { stroke: connected ? '#818cf8' : '#24375f', strokeWidth: connected ? 2.4 : 1.6 },
        markerEnd: { type: MarkerType.ArrowClosed, color: connected ? '#818cf8' : '#24375f' },
      };
    }));
  }, [setEdges]);

  const selectedNode = selectedId ? model?.graphNodes.find((node) => node.id === selectedId) : null;
  const detail = selectedId ? model?.details[selectedId] : null;
  const hasGraph = Boolean(model?.graphNodes.length);
  const isUnavailable = investigation && (!model || !hasGraph);

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl">
      <PageHeader
        title="X-ray Map — Behavioural Connections"
        subtitle={model?.synthetic
          ? 'Synthetic sample graph for demonstration only. Connections show illustrative record associations; they do not prove common identity or coordinated intent.'
          : 'Relationships are limited to explicit sender, similarity-group, claim, and URL associations in the selected result. A shared investigation or claim does not imply coordination.'}
        breadcrumbs={[{ label: 'Dashboard', to: '/dashboard' }, { label: 'X-ray Map' }]}
        actions={model?.synthetic || hasGraph ? <>
          <span className={getProvenanceBadgeClass(investigation)}>{getProvenanceLabel(investigation)}</span>
          <button type="button" onClick={resetView} className="btn-ghost"><RotateCcw className="h-4 w-4" /> Reset view</button>
        </> : <span className={getProvenanceBadgeClass(investigation)}>{getProvenanceLabel(investigation)}</span>}
      />

      {!investigation ? (
        <EmptyState title="No investigation selected" description="Select or run an investigation to view its available relationship records." />
      ) : isUnavailable ? (
        <EmptyState
          title="Relationship mapping unavailable"
          description="This result does not include graph-compatible message, sender, similarity-group, claim, or URL records. No synthetic graph is shown."
        />
      ) : (
        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="card flex h-[440px] min-w-0 flex-col overflow-hidden sm:h-[520px] lg:h-[min(68vh,700px)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700/60 bg-navy-950/70 px-3.5 py-2.5 sm:px-4">
              <button
                type="button"
                onClick={() => setLegendOpen((open) => !open)}
                aria-expanded={legendOpen}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 transition-colors hover:text-white"
              >
                <Network className="h-3.5 w-3.5 text-primary-300" />
                Legend
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${legendOpen ? 'rotate-180' : ''}`} />
              </button>
              {legendOpen && (
                <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  {LEGEND.map((item) => (
                    <li key={item.label} className="flex items-center gap-1.5 text-xs text-slate-300">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                      <span>{item.label}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div ref={canvasWrapperRef} className="relative min-h-0 w-full flex-1">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeClick={onNodeClick}
                onInit={() => fitGraphToCanvas(0)}
                fitView
                fitViewOptions={{ padding: 0.16 }}
                minZoom={0.2}
                maxZoom={2}
                proOptions={{ hideAttribution: true }}
                nodesDraggable
                nodesConnectable={false}
              >
                <Background color="#1a2a4f" gap={18} />
                <Controls showInteractive={false} />
              </ReactFlow>
            </div>
          </div>

          <aside className="card min-w-0 overflow-x-hidden p-5 lg:h-[min(68vh,700px)] lg:overflow-y-auto" aria-label="Node detail panel">
            {!detail || !selectedNode ? (
              <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 text-center lg:h-full">
                <Network className="h-8 w-8 text-slate-500" />
                <h2 className="text-sm font-semibold text-white">Select a node</h2>
                <p className="max-w-[240px] text-xs leading-relaxed text-slate-400">Node details will show only records associated with the selected node.</p>
              </div>
            ) : (
              <div className="min-w-0 animate-fade-up">
                <span className="badge" style={{ color: NODE_COLORS[selectedNode.type].border, border: `1px solid ${NODE_COLORS[selectedNode.type].border}55`, backgroundColor: `${NODE_COLORS[selectedNode.type].border}1a` }}>{selectedNode.type}</span>
                <h2 className="mt-3 break-all text-base font-semibold text-white">{selectedNode.label}</h2>
                <dl className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between gap-2 rounded-lg border border-navy-700 bg-navy-850/70 px-3 py-2"><dt className="text-slate-500">Node type</dt><dd className="text-right font-medium text-slate-200">{detail.type}</dd></div>
                  <div className="flex justify-between gap-2 rounded-lg border border-navy-700 bg-navy-850/70 px-3 py-2"><dt className="text-slate-500">Connections</dt><dd className="font-medium text-slate-200">{detail.connections}</dd></div>
                </dl>
                <p className="mt-4 flex items-start gap-2 rounded-xl border border-primary-500/30 bg-primary-600/10 p-3 text-xs leading-relaxed text-slate-300"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-300" /> <span className="min-w-0 break-words">{detail.note}</span></p>
                {detail.messages.length > 0 && <>
                  <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">Associated messages and examples</h3>
                  <ul className="mt-2 space-y-2">
                    {detail.messages.map((message, index) => <li key={`${message.sender}-${message.timestamp}-${index}`} className="rounded-xl border border-navy-700 bg-navy-900 p-3">
                      <p className="break-words text-[11px] text-slate-500"><span className="font-semibold text-slate-300">{message.sender}</span>{message.timestamp && <> · {formatDateTime(message.timestamp)}</>}</p>
                      {message.claimExample && <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-warning-400">Example associated with claim record · not an attributed verbatim message</p>}
                      <p className="mt-1 break-words text-xs leading-relaxed text-slate-300">{message.content}</p>
                    </li>)}
                  </ul>
                </>}
                {detail.evidence.length > 0 && <>
                  <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">Associated evidence records</h3>
                  <ul className="mt-2 space-y-2">{detail.evidence.map((record) => <li key={record.id} className="rounded-xl border border-navy-700 bg-navy-900 p-3">
                    <p className="text-[11px] text-slate-500">{record.category} · {formatDateTime(record.timestamp)}</p>
                    <p className="mt-1 break-words text-xs leading-relaxed text-slate-300">{record.description}</p>
                  </li>)}</ul>
                </>}
                {detail.messages.length === 0 && detail.evidence.length === 0 && <p className="mt-4 text-xs text-slate-500">No additional message or evidence records are associated with this node.</p>}
                <p className="mt-4 text-[11px] leading-relaxed text-slate-500">Associations represent records, not verified identities, causation, or coordinated intent.</p>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

export default function XrayMap() {
  return <ReactFlowProvider><XrayMapInner /></ReactFlowProvider>;
}
