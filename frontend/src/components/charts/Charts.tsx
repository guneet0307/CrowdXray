import { useEffect, useId, useRef, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';

const axisStyle = { fill: '#94a3b8', fontSize: 11 };
const gridStroke = '#1a2a4f';
const tooltipStyle = {
  backgroundColor: '#0d1730',
  border: '1px solid #24375f',
  borderRadius: 12,
  color: '#e2e8f0',
  fontSize: 12,
};

function formatTimestampTick(value: number, includeYear: boolean): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    ...(includeYear ? { year: '2-digit' as const } : {}),
    hour: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('day')} ${part('month')}${includeYear ? ` ${part('year')}` : ''} ${part('hour')}:00`;
}

function formatDateOnlyTick(value: number, includeYear: boolean): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    ...(includeYear ? { year: '2-digit' as const } : {}),
    timeZone: 'UTC',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('day')} ${part('month')}${includeYear ? ` ${part('year')}` : ''}`;
}

function formatHourRangeTooltip(value: number): string {
  const start = new Date(value);
  if (!Number.isFinite(start.getTime())) return 'Invalid timestamp';
  const end = new Date(value + 3_600_000);
  const datePart = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(start);
  const startHour = String(start.getUTCHours()).padStart(2, '0');
  const endHour = String(end.getUTCHours()).padStart(2, '0');
  return `${datePart}, ${startHour}:00–${endHour}:00 UTC`;
}

function formatTimestampTooltip(value: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(new Date(value));
}

function needsYear(timestamps: number[]): boolean {
  return new Set(timestamps.map((timestamp) => new Date(timestamp).getUTCFullYear())).size > 1;
}

function computeIntegerYAxis(maxCount: number): { domainMax: number; ticks: number[]; width: number } {
  const safeMax = Number.isFinite(maxCount) && maxCount > 0 ? Math.ceil(maxCount) : 0;
  let domainMax: number;
  let step: number;

  if (safeMax === 0) {
    domainMax = 4;
    step = 1;
  } else if (safeMax <= 5) {
    domainMax = safeMax;
    step = 1;
  } else {
    const targetIntervals = 4;
    const rawStep = safeMax / targetIntervals;
    const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const normalized = rawStep / magnitude;
    const niceMultiplier = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
    step = Math.max(1, Math.ceil(niceMultiplier * magnitude));
    domainMax = Math.ceil(safeMax / step) * step;
  }

  const ticks: number[] = [];
  for (let tick = 0; tick <= domainMax; tick += step) {
    ticks.push(tick);
  }
  const maxLabelLength = String(domainMax).length;
  const width = Math.max(36, Math.min(64, 18 + maxLabelLength * 8));
  return { domainMax, ticks, width };
}

interface ActivityTooltipProps {
  active?: boolean;
  payload?: Array<{
    value?: number;
    payload?: { timestamp: number; hour: string; count: number };
  }>;
}

function ActivityTooltip({ active, payload }: ActivityTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point || !Number.isFinite(point.timestamp)) return null;
  const count = Number.isFinite(point.count) ? point.count : 0;

  return (
    <div className="pointer-events-none rounded-xl border border-navy-600/90 bg-navy-850/95 px-3.5 py-2.5 text-xs shadow-card backdrop-blur-sm">
      <p className="font-medium text-slate-300">{formatHourRangeTooltip(point.timestamp)}</p>
      <p className="mt-1 flex items-baseline gap-1.5 text-slate-400">
        <span className="h-2 w-2 rounded-full bg-teal-400" aria-hidden="true" />
        <span className="font-semibold text-white">{count.toLocaleString('en-GB')}</span>
        <span>{count === 1 ? 'message' : 'messages'}</span>
      </p>
    </div>
  );
}

function buildVisibleDateTickLabels(
  points: Array<{ timestamp: number }>,
  chartWidth: number,
  yAxisWidth: number,
  includeYear: boolean,
): Map<number, string> {
  const visibleLabels = new Map<number, string>();
  if (points.length === 0) return visibleLabels;

  const dateGroups: Array<{ label: string; midIndex: number }> = [];
  let currentKey = '';
  let startIndex = 0;

  points.forEach((point, index) => {
    const key = new Date(point.timestamp).toISOString().slice(0, 10);
    if (index === 0) {
      currentKey = key;
      startIndex = 0;
    } else if (key !== currentKey) {
      dateGroups.push({
        label: formatDateOnlyTick(points[startIndex].timestamp, includeYear),
        midIndex: Math.floor((startIndex + index - 1) / 2),
      });
      currentKey = key;
      startIndex = index;
    }
  });
  dateGroups.push({
    label: formatDateOnlyTick(points[startIndex].timestamp, includeYear),
    midIndex: Math.floor((startIndex + points.length - 1) / 2),
  });

  if (dateGroups.length === 1) {
    visibleLabels.set(dateGroups[0].midIndex, dateGroups[0].label);
    return visibleLabels;
  }

  const plotWidth = Math.max(180, chartWidth - yAxisWidth - 40);
  const labelSlot = (includeYear ? 66 : 48) + 24;
  const maxLabels = Math.max(2, Math.floor(plotWidth / labelSlot));
  const dateStep = dateGroups.length <= maxLabels ? 1 : Math.ceil(dateGroups.length / maxLabels);
  const totalSpan = Math.max(1, points.length - 1);

  let lastPx = -Infinity;
  for (let i = 0; i < dateGroups.length; i += dateStep) {
    const group = dateGroups[i];
    const px = (group.midIndex / totalSpan) * plotWidth;
    if (px - lastPx >= labelSlot || visibleLabels.size === 0) {
      visibleLabels.set(group.midIndex, group.label);
      lastPx = px;
    }
  }

  return visibleLabels;
}

export function ActivityChart({ data }: { data: { timestamp: number; hour: string; count: number }[] }) {
  const gradientId = useId().replace(/:/g, '');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(440);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    const updateWidth = () => {
      const nextWidth = node.getBoundingClientRect().width;
      if (nextWidth > 0) setChartWidth(nextWidth);
    };

    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const cleanData = data
    .filter((point) => Number.isFinite(point.timestamp) && Number.isFinite(point.count))
    .map((point) => ({
      ...point,
      count: Math.max(0, Math.round(point.count)),
    }))
    .sort((a, b) => a.timestamp - b.timestamp);

  if (cleanData.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-400">
        No hourly message activity available.
      </div>
    );
  }

  const includeYear = needsYear(cleanData.map((point) => point.timestamp));
  const maxCount = cleanData.reduce((max, point) => Math.max(max, point.count), 0);
  const { domainMax, ticks, width: yAxisWidth } = computeIntegerYAxis(maxCount);
  const visibleDateLabels = buildVisibleDateTickLabels(cleanData, chartWidth, yAxisWidth, includeYear);

  return (
    <div ref={containerRef} className="flex h-full w-full min-w-0 flex-col">
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={cleanData}
            margin={{ top: 12, right: 24, left: 4, bottom: 8 }}
            barCategoryGap="22%"
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#818cf8" stopOpacity={0.95} />
                <stop offset="100%" stopColor="#4f46e5" stopOpacity={0.78} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="timestamp"
              tick={axisStyle}
              tickFormatter={(_value: number | string, index: number) => visibleDateLabels.get(index) ?? ''}
              tickLine={false}
              axisLine={{ stroke: gridStroke }}
              interval={0}
              padding={{ left: 12, right: 16 }}
              tickMargin={8}
            />
            <YAxis
              domain={[0, domainMax]}
              ticks={ticks}
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              width={yAxisWidth}
              tickFormatter={(value: number) => value.toLocaleString('en-GB')}
            />
            <Tooltip
              content={<ActivityTooltip />}
              cursor={false}
              isAnimationActive={false}
              wrapperStyle={{ pointerEvents: 'none', outline: 'none', zIndex: 20 }}
            />
            <Bar
              dataKey="count"
              name="Messages"
              fill={`url(#${gradientId})`}
              maxBarSize={40}
              minPointSize={0}
              radius={[4, 4, 0, 0]}
              activeBar={{ fill: '#2dd4bf', stroke: 'none' }}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 flex items-center justify-between px-2 text-[11px] text-slate-500">
        <span>{cleanData.length === 1 ? '1 hourly bucket' : `${cleanData.length} hourly buckets`}</span>
        <span>Time axis: UTC</span>
      </div>
    </div>
  );
}

export function RiskChart({ data }: { data: { category: string; value: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, left: 40, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" tick={axisStyle} tickLine={false} axisLine={false} allowDecimals={false} />
        <YAxis type="category" dataKey="category" tick={axisStyle} tickLine={false} axisLine={false} width={130} />
        <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#6366f122' }} />
        <Bar dataKey="value" name="Messages flagged" fill="#818cf8" radius={[0, 4, 4, 0]} barSize={14} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function DistributionChart({ data }: { data: { sender: string; normal: number; promotional: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 18 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="sender" tick={axisStyle} tickLine={false} axisLine={{ stroke: gridStroke }} interval={0} />
        <YAxis tick={axisStyle} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#6366f122' }} />
        <Legend wrapperStyle={{ fontSize: 11, color: '#94a3b8' }} />
        <Bar dataKey="normal" name="Normal" stackId="messages" fill="#38bdf8" radius={[0, 0, 0, 0]} />
        <Bar dataKey="promotional" name="Promotional" stackId="messages" fill="#ef4444" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function PromoOverTimeChart({ data }: { data: { timestamp: number; hour: string; promo: number; total: number }[] }) {
  const includeYear = needsYear(data.map((point) => point.timestamp));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
        <XAxis
          type="number"
          dataKey="timestamp"
          scale="time"
          domain={['dataMin', 'dataMax']}
          tick={axisStyle}
          tickFormatter={(value: number) => formatTimestampTick(value, includeYear)}
          tickLine={false}
          axisLine={{ stroke: gridStroke }}
          tickCount={5}
          minTickGap={24}
          padding={{ left: 8, right: 8 }}
        />
        <YAxis tick={axisStyle} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip contentStyle={tooltipStyle} labelFormatter={(value) => formatTimestampTooltip(Number(value))} />
        <Legend wrapperStyle={{ fontSize: 11, color: '#94a3b8' }} />
        <Line type="monotone" dataKey="total" name="All messages" stroke="#38bdf8" strokeWidth={2} dot={{ r: 3, fill: '#38bdf8' }} />
        <Line type="monotone" dataKey="promo" name="Promotional" stroke="#ef4444" strokeWidth={2} dot={{ r: 3, fill: '#ef4444' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}
