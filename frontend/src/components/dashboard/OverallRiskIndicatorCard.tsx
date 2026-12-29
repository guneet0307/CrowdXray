interface OverallRiskIndicatorCardProps {
  score: number;
  maxScore: number;
  riskLevel: string;
  signals: string[];
  qualification: string;
  summaryOverride?: string;
  className?: string;
}

function normalizeRiskLevel(level: string, score: number, maxScore: number): 'Low' | 'Medium' | 'High' {
  const lower = level.trim().toLowerCase();
  if (lower === 'high' || lower === 'critical') return 'High';
  if (lower === 'medium' || lower === 'moderate') return 'Medium';
  if (lower === 'low') return 'Low';
  const pct = maxScore > 0 ? (score / maxScore) * 100 : score;
  if (pct >= 60) return 'High';
  if (pct >= 25) return 'Medium';
  return 'Low';
}

function formatScore(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, (m) => (m === '.' ? '' : m));
}

export default function OverallRiskIndicatorCard({
  score,
  maxScore,
  riskLevel,
  signals,
  qualification,
  summaryOverride,
  className = '',
}: OverallRiskIndicatorCardProps) {
  const level = normalizeRiskLevel(riskLevel, score, maxScore);
  const meta =
    level === 'Low'
      ? {
          recommendation: 'RECOMMENDED',
          heading: 'Lower-risk assessment',
          defaultSummary:
            'The available evidence does not currently show substantial suspicious activity. Continue independent verification before making investment decisions.',
          style: 'border-success-500/40 bg-success-500/10 text-success-300',
          badgeStyle: 'border border-success-500/40 bg-success-500/15 text-success-400',
          barColor: 'bg-success-500',
        }
      : level === 'Medium'
        ? {
            recommendation: 'CAUTION',
            heading: 'Moderate-risk assessment',
            defaultSummary:
              'The available evidence shows notable promotional or risk indicators that warrant caution and independent verification before acting.',
            style: 'border-warning-400/40 bg-warning-400/10 text-warning-300',
            badgeStyle: 'border border-warning-400/40 bg-warning-400/15 text-warning-400',
            barColor: 'bg-warning-400',
          }
        : {
            recommendation: 'NOT RECOMMENDED',
            heading: 'High-risk assessment',
            defaultSummary:
              'The available evidence shows substantial suspicious activity and this source should not be relied on for investment recommendations without further independent verification.',
            style: 'border-danger-500/40 bg-danger-500/10 text-danger-300',
            badgeStyle: 'border border-danger-500/40 bg-danger-500/15 text-danger-300',
            barColor: 'bg-danger-500',
          };

  const displaySignals = Array.from(new Set(signals.map((s) => s.trim()).filter(Boolean)));
  const summary = summaryOverride?.trim() || meta.defaultSummary;
  const resolvedMax = maxScore > 0 ? maxScore : 100;
  const progressPct = resolvedMax > 0 && Number.isFinite(score)
    ? Math.max(0, Math.min(100, Math.round((score / resolvedMax) * 100)))
    : 0;

  return (
    <section className={`card card-pad ${className}`} aria-labelledby="overall-risk-indicator-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="overall-risk-indicator-heading" className="text-base font-semibold text-white">
          Overall Risk Indicator
        </h2>
        <span className={`badge ${meta.badgeStyle}`}>
          {level} risk
        </span>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-stretch">
        <div className="flex flex-col justify-center rounded-xl border border-navy-700/70 bg-navy-850/60 p-4 sm:p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">Overall Score</p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-display text-4xl font-bold tracking-tight text-white">
              {formatScore(score)}
            </span>
            <span className="text-base font-medium text-slate-400">/ {formatScore(resolvedMax)}</span>
          </div>
          <p className="mt-1.5 text-sm text-slate-400">
            Risk level: <span className="font-medium text-slate-200">{level}</span>
          </p>
          <div
            className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-navy-700/80"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Overall risk score progress"
          >
            <div
              className={`h-full rounded-full transition-all duration-500 ${meta.barColor}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className={`flex flex-col justify-center rounded-xl border p-4 sm:p-5 ${meta.style}`}>
          <p className="text-xs font-semibold uppercase tracking-wider">Assessment result</p>
          <p className="mt-1 font-display text-2xl font-bold">{meta.recommendation}</p>
          <p className="mt-1 text-sm font-semibold">{meta.heading}</p>
          <p className="mt-2 max-w-3xl text-xs leading-relaxed">{summary}</p>
          {displaySignals.length > 0 && (
            <p className="mt-2 max-w-3xl text-xs leading-relaxed">
              <span className="font-semibold">Main contributing signals:</span>{' '}
              {displaySignals.join(', ')}.
            </p>
          )}
          <p className="mt-2 max-w-3xl text-xs leading-relaxed">{qualification}</p>
        </div>
      </div>
    </section>
  );
}
