import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { SectionAssessment } from '../types/assessment';
import {
  classifyProficiencyLevelByMps,
  computeSectionMetrics,
  ConsolidatedLearningAreaRow,
  OverallMpsByTermRow,
} from '../utils/calculations';

const BAND_COLORS = {
  hp: '#15803D', // Highly Proficient (90-100%)
  p: '#0D9488', // Proficient (75-89%)
  np: '#C99422', // Nearly Proficient (50-74%)
  lp: '#EA580C', // Low Proficient (25-49%)
  notP: '#DC2626', // Not Proficient (0-24%)
};

function getMpsBarColor(mps: number): string {
  if (mps >= 90) return BAND_COLORS.hp;
  if (mps >= 75) return '#661224';
  if (mps >= 50) return BAND_COLORS.np;
  if (mps >= 25) return BAND_COLORS.lp;
  return BAND_COLORS.notP;
}

function truncateLabel(label: string, maxLen = 16): string {
  if (label.length <= maxLen) return label;
  return `${label.slice(0, maxLen - 1)}…`;
}

// ============================================================================
// 1. CONSOLIDATED ASSESSMENT RESULTS GRAPH (Admin & Teacher)
// ============================================================================

interface ConsolidatedAssessmentChartProps {
  title: string;
  subtitle: string;
  records: SectionAssessment[];
  mode?: 'section' | 'subject';
}

export const ConsolidatedAssessmentChart: React.FC<ConsolidatedAssessmentChartProps> = ({
  title,
  subtitle,
  records,
  mode = 'section',
}) => {
  const [chartType, setChartType] = useState<'mps' | 'proficiency'>('mps');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const items = useMemo(() => {
    const completed = records.filter(
      (r) => r.examStatus === 'completed' && (r.actualTakers > 0 || r.mps > 0)
    );
    return completed.map((rec) => {
      const m = computeSectionMetrics(rec, false);
      const label =
        mode === 'subject'
          ? `${rec.subject} (${rec.section})`
          : `${rec.section}`;
      const fullLabel = `${rec.subjectHeader} · ${rec.section} (${rec.term})`;
      return {
        id: rec.id,
        label,
        fullLabel,
        mps: m.mps,
        pScore: m.pScore,
        takers: rec.actualTakers || m.totalNOfTakers,
        hp: m.bands[0]?.percentage ?? 0,
        p: m.bands[1]?.percentage ?? 0,
        np: m.bands[2]?.percentage ?? 0,
        lp: m.bands[3]?.percentage ?? 0,
        notP: m.bands[4]?.percentage ?? 0,
      };
    });
  }, [records, mode]);

  if (items.length === 0) {
    return (
      <div className="bg-white border border-stone-200 rounded-lg p-6 text-center">
        <p className="text-xs font-semibold text-stone-700">{title}</p>
        <p className="mt-1 text-xs text-stone-500">
          Graph will render automatically once at least one section completes its examination for this selection.
        </p>
      </div>
    );
  }

  const svgWidth = Math.max(680, items.length * 88 + 90);
  const svgHeight = 290;
  const padLeft = 52;
  const padRight = 24;
  const padTop = 28;
  const padBottom = 74;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const slotW = plotW / items.length;
  const barW = Math.min(48, Math.max(22, slotW * 0.56));
  const yTicks = [0, 25, 50, 75, 100];
  const hovered = hoveredIdx !== null ? items[hoveredIdx] : null;

  return (
    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="w-4 h-4 text-[#661224] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-stone-900 truncate">
              {title}
            </h3>
            <p className="text-[11px] text-stone-500 truncate">{subtitle}</p>
          </div>
        </div>

        <div className="no-print grid grid-cols-2 sm:inline-flex items-center p-0.5 bg-stone-200/80 rounded-md w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setChartType('mps')}
            className={`px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              chartType === 'mps'
                ? 'bg-white text-[#661224] shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            MPS (%) Chart
          </button>
          <button
            type="button"
            onClick={() => setChartType('proficiency')}
            className={`px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              chartType === 'proficiency'
                ? 'bg-white text-[#661224] shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Proficiency Levels (%)
          </button>
        </div>
      </div>

      {/* Hover / Tap Readout Strip */}
      <div className="px-3.5 sm:px-5 py-2 border-b border-stone-100 bg-white flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600 min-h-[34px]">
        {hovered ? (
          <>
            <span className="font-semibold text-[#661224]">{hovered.fullLabel}</span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums">
              <span>MPS: <strong className="text-stone-900">{hovered.mps.toFixed(2)}%</strong></span>
              <span>Level: <strong className="text-stone-900">{classifyProficiencyLevelByMps(hovered.mps)}</strong></span>
              <span>Takers: <strong className="text-stone-900">{hovered.takers}</strong></span>
              <span>HP: {hovered.hp.toFixed(1)}%</span>
              <span>P: {hovered.p.toFixed(1)}%</span>
              <span>NP: {hovered.np.toFixed(1)}%</span>
              <span>LP: {hovered.lp.toFixed(1)}%</span>
              <span>NotP: {hovered.notP.toFixed(1)}%</span>
            </div>
          </>
        ) : (
          <span className="text-stone-400">
            Hover or tap any bar to inspect exact MPS, proficiency percentages, and learner counts.
          </span>
        )}
      </div>

      <div className="p-3 sm:p-4 overflow-x-auto sheet-scroll">
        <svg
          width="100%"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="min-w-[640px] block"
          role="img"
          aria-label={title}
        >
          {/* Gridlines & Y-Axis */}
          {yTicks.map((tick) => {
            const y = padTop + plotH - (tick / 100) * plotH;
            const isTarget = tick === 75;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  x2={svgWidth - padRight}
                  y1={y}
                  y2={y}
                  stroke={isTarget ? '#C99422' : '#E7E5E4'}
                  strokeDasharray={isTarget ? '4 4' : undefined}
                  strokeWidth={isTarget ? 1.25 : 1}
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-stone-500 text-[10px] font-mono"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {/* Bars */}
          {items.map((item, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const x = cx - barW / 2;
            const isHovered = hoveredIdx === idx;

            if (chartType === 'mps') {
              const clamped = Math.max(0, Math.min(100, item.mps));
              const h = (clamped / 100) * plotH;
              const y = padTop + plotH - h;
              const fill = getMpsBarColor(item.mps);
              return (
                <g
                  key={item.id}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={Math.max(2, h)}
                    rx={3}
                    fill={fill}
                    opacity={hoveredIdx === null || isHovered ? 0.95 : 0.45}
                  />
                  <text
                    x={cx}
                    y={Math.max(padTop - 6, y - 6)}
                    textAnchor="middle"
                    className="fill-stone-800 text-[10px] font-mono font-bold"
                  >
                    {item.mps.toFixed(1)}%
                  </text>
                  <text
                    x={cx}
                    y={padTop + plotH + 16}
                    textAnchor="middle"
                    className="fill-stone-700 text-[10px] font-medium"
                  >
                    {truncateLabel(item.label, 14)}
                  </text>
                  <text
                    x={cx}
                    y={padTop + plotH + 30}
                    textAnchor="middle"
                    className="fill-stone-400 text-[9px] font-mono"
                  >
                    n={item.takers}
                  </text>
                </g>
              );
            }

            // Stacked Proficiency % bar
            const segments = [
              { val: item.notP, color: BAND_COLORS.notP },
              { val: item.lp, color: BAND_COLORS.lp },
              { val: item.np, color: BAND_COLORS.np },
              { val: item.p, color: BAND_COLORS.p },
              { val: item.hp, color: BAND_COLORS.hp },
            ];
            let accY = padTop + plotH;
            return (
              <g
                key={item.id}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
                className="cursor-pointer"
              >
                {segments.map((seg, sIdx) => {
                  const segH = (Math.max(0, Math.min(100, seg.val)) / 100) * plotH;
                  accY -= segH;
                  if (segH <= 0.5) return null;
                  return (
                    <rect
                      key={sIdx}
                      x={x}
                      y={accY}
                      width={barW}
                      height={segH}
                      fill={seg.color}
                      opacity={hoveredIdx === null || isHovered ? 0.95 : 0.45}
                    />
                  );
                })}
                <text
                  x={cx}
                  y={padTop + plotH + 16}
                  textAnchor="middle"
                  className="fill-stone-700 text-[10px] font-medium"
                >
                  {truncateLabel(item.label, 14)}
                </text>
                <text
                  x={cx}
                  y={padTop + plotH + 30}
                  textAnchor="middle"
                  className="fill-stone-400 text-[9px] font-mono"
                >
                  MPS {item.mps.toFixed(1)}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Legend */}
      <div className="px-4 sm:px-5 py-2.5 bg-[#FAF8F8] border-t border-stone-200 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-stone-600">
        {chartType === 'mps' ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.hp }} />
              Highly Proficient (90–100%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block bg-[#661224]" />
              Proficient (75–89%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.np }} />
              Nearly Proficient (50–74%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.lp }} />
              Low Proficient (25–49%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.notP }} />
              Not Proficient (0–24%)
            </span>
            <span className="text-stone-400 ml-auto">Dashed gold line = 75% Proficiency Target</span>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.hp }} />
              Highly Proficient
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.p }} />
              Proficient
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.np }} />
              Nearly Proficient
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.lp }} />
              Low Proficient
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: BAND_COLORS.notP }} />
              Not Proficient
            </span>
          </>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 2. OVERALL MPS FOR JHS, SHS BY TERM GRAPH (Admin)
// ============================================================================

interface OverallMpsByTermChartProps {
  rows: OverallMpsByTermRow[];
  schoolYear: string;
}

export const OverallMpsByTermChart: React.FC<OverallMpsByTermChartProps> = ({
  rows,
  schoolYear,
}) => {
  const jhs = rows.find((r) => r.label === 'JHS');
  const shs = rows.find((r) => r.label === 'SHS');
  const avg = rows.find((r) => r.label === 'Average');

  const categories = [
    { label: 'Term 1', jhs: jhs?.term1 ?? null, shs: shs?.term1 ?? null, avg: avg?.term1 ?? null },
    { label: 'Term 2', jhs: jhs?.term2 ?? null, shs: shs?.term2 ?? null, avg: avg?.term2 ?? null },
    { label: 'Term 3', jhs: jhs?.term3 ?? null, shs: shs?.term3 ?? null, avg: avg?.term3 ?? null },
    { label: 'Total', jhs: jhs?.total ?? null, shs: shs?.total ?? null, avg: avg?.total ?? null },
  ];

  const svgWidth = 680;
  const svgHeight = 260;
  const padLeft = 48;
  const padRight = 24;
  const padTop = 26;
  const padBottom = 46;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const groupW = plotW / categories.length;
  const barW = 28;
  const barGap = 8;
  const yTicks = [0, 25, 50, 75, 100];

  return (
    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
      <div className="px-4 sm:px-5 py-3 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[#661224]" />
          <h4 className="text-xs sm:text-sm font-bold text-stone-900">
            Overall MPS Graph — JHS vs. SHS by Term ({schoolYear})
          </h4>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-stone-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#661224] inline-block" />
            JHS
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#C99422] inline-block" />
            SHS
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#15803D] inline-block" />
            Average
          </span>
        </div>
      </div>

      <div className="p-3 sm:p-4 overflow-x-auto sheet-scroll">
        <svg
          width="100%"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="min-w-[540px] block"
          role="img"
          aria-label="Overall MPS for JHS, SHS by Term graph"
        >
          {yTicks.map((tick) => {
            const y = padTop + plotH - (tick / 100) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  x2={svgWidth - padRight}
                  y1={y}
                  y2={y}
                  stroke={tick === 75 ? '#C99422' : '#E7E5E4'}
                  strokeDasharray={tick === 75 ? '4 4' : undefined}
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-stone-500 text-[10px] font-mono"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {categories.map((cat, idx) => {
            const cx = padLeft + idx * groupW + groupW / 2;
            const totalBarsW = barW * 3 + barGap * 2;
            const startX = cx - totalBarsW / 2;
            const series = [
              { val: cat.jhs, color: '#661224' },
              { val: cat.shs, color: '#C99422' },
              { val: cat.avg, color: '#15803D' },
            ];

            return (
              <g key={cat.label}>
                {series.map((s, sIdx) => {
                  const bx = startX + sIdx * (barW + barGap);
                  const val = s.val ?? 0;
                  const h = s.val !== null ? (Math.max(0, Math.min(100, val)) / 100) * plotH : 0;
                  const y = padTop + plotH - h;
                  return (
                    <g key={sIdx}>
                      {s.val !== null ? (
                        <>
                          <rect
                            x={bx}
                            y={y}
                            width={barW}
                            height={Math.max(2, h)}
                            rx={3}
                            fill={s.color}
                          />
                          <text
                            x={bx + barW / 2}
                            y={Math.max(padTop - 5, y - 5)}
                            textAnchor="middle"
                            className="fill-stone-800 text-[9.5px] font-mono font-bold"
                          >
                            {val.toFixed(1)}%
                          </text>
                        </>
                      ) : (
                        <text
                          x={bx + barW / 2}
                          y={padTop + plotH - 6}
                          textAnchor="middle"
                          className="fill-stone-300 text-[9px] font-mono"
                        >
                          —
                        </text>
                      )}
                    </g>
                  );
                })}
                <text
                  x={cx}
                  y={padTop + plotH + 22}
                  textAnchor="middle"
                  className="fill-stone-800 text-[11px] font-semibold"
                >
                  {cat.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

// ============================================================================
// 3. CONSOLIDATED LEARNING AREA / GRADE LEVEL GRAPH (JHS, SHS Core, Grade 7-12)
// ============================================================================

interface LearningAreaConsolidatedChartProps {
  title: string;
  subtitle: string;
  rows: ConsolidatedLearningAreaRow[];
  meanRow: ConsolidatedLearningAreaRow;
}

export const LearningAreaConsolidatedChart: React.FC<LearningAreaConsolidatedChartProps> = ({
  title,
  subtitle,
  rows,
  meanRow,
}) => {
  const [chartMode, setChartMode] = useState<'mps' | 'proficiency'>('mps');
  const displayRows = useMemo(() => {
    const base = [...rows];
    if (meanRow.hasData) {
      base.push(meanRow);
    }
    return base;
  }, [rows, meanRow]);

  const anyData = displayRows.some((r) => r.hasData);

  if (!anyData) {
    return (
      <div className="bg-white border border-stone-200 rounded-lg p-5 text-center">
        <p className="text-xs font-semibold text-stone-700">{title}</p>
        <p className="mt-1 text-xs text-stone-500">
          No completed examination data recorded for this term yet.
        </p>
      </div>
    );
  }

  const svgWidth = Math.max(680, displayRows.length * 82 + 80);
  const svgHeight = 275;
  const padLeft = 48;
  const padRight = 22;
  const padTop = 28;
  const padBottom = 64;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const slotW = plotW / displayRows.length;
  const barW = Math.min(44, Math.max(20, slotW * 0.56));
  const yTicks = [0, 25, 50, 75, 100];

  return (
    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
      <div className="px-4 sm:px-5 py-3 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="w-4 h-4 text-[#661224] shrink-0" />
          <div className="min-w-0">
            <h4 className="text-xs sm:text-sm font-bold text-stone-900 truncate">{title}</h4>
            <p className="text-[11px] text-stone-500 truncate">{subtitle}</p>
          </div>
        </div>
        <div className="no-print grid grid-cols-2 sm:inline-flex items-center p-0.5 bg-stone-200/80 rounded-md w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setChartMode('mps')}
            className={`px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              chartMode === 'mps'
                ? 'bg-white text-[#661224] shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            MPS (%)
          </button>
          <button
            type="button"
            onClick={() => setChartMode('proficiency')}
            className={`px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              chartMode === 'proficiency'
                ? 'bg-white text-[#661224] shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            Proficiency Breakdown
          </button>
        </div>
      </div>

      <div className="p-3 sm:p-4 overflow-x-auto sheet-scroll">
        <svg
          width="100%"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="min-w-[600px] block"
          role="img"
          aria-label={title}
        >
          {yTicks.map((tick) => {
            const y = padTop + plotH - (tick / 100) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  x2={svgWidth - padRight}
                  y1={y}
                  y2={y}
                  stroke={tick === 75 ? '#C99422' : '#E7E5E4'}
                  strokeDasharray={tick === 75 ? '4 4' : undefined}
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-stone-500 text-[10px] font-mono"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {displayRows.map((row, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const x = cx - barW / 2;
            const isMean = row.label === 'MEAN:';

            if (!row.hasData) {
              return (
                <g key={row.label}>
                  <text
                    x={cx}
                    y={padTop + plotH - 6}
                    textAnchor="middle"
                    className="fill-stone-300 text-[10px] font-mono"
                  >
                    —
                  </text>
                  <text
                    x={cx}
                    y={padTop + plotH + 18}
                    textAnchor="middle"
                    className="fill-stone-400 text-[10px]"
                  >
                    {truncateLabel(row.label, 12)}
                  </text>
                </g>
              );
            }

            if (chartMode === 'mps') {
              const mps = row.mps ?? 0;
              const h = (Math.max(0, Math.min(100, mps)) / 100) * plotH;
              const y = padTop + plotH - h;
              const fill = isMean ? '#93640C' : getMpsBarColor(mps);
              return (
                <g key={row.label}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={Math.max(2, h)}
                    rx={3}
                    fill={fill}
                  />
                  <text
                    x={cx}
                    y={Math.max(padTop - 5, y - 6)}
                    textAnchor="middle"
                    className="fill-stone-800 text-[10px] font-mono font-bold"
                  >
                    {mps.toFixed(1)}%
                  </text>
                  <text
                    x={cx}
                    y={padTop + plotH + 18}
                    textAnchor="middle"
                    className={`text-[10px] ${
                      isMean ? 'fill-[#661224] font-bold' : 'fill-stone-700 font-medium'
                    }`}
                  >
                    {truncateLabel(row.label, 12)}
                  </text>
                  <text
                    x={cx}
                    y={padTop + plotH + 33}
                    textAnchor="middle"
                    className="fill-stone-400 text-[9px]"
                  >
                    {truncateLabel(row.proficiencyLevel, 13)}
                  </text>
                </g>
              );
            }

            const segments = [
              { val: row.notProficientPct ?? 0, color: BAND_COLORS.notP },
              { val: row.lowProficientPct ?? 0, color: BAND_COLORS.lp },
              { val: row.nearlyProficientPct ?? 0, color: BAND_COLORS.np },
              { val: row.proficientPct ?? 0, color: BAND_COLORS.p },
              { val: row.highlyProficientPct ?? 0, color: BAND_COLORS.hp },
            ];
            let accY = padTop + plotH;
            return (
              <g key={row.label}>
                {segments.map((seg, sIdx) => {
                  const segH = (Math.max(0, Math.min(100, seg.val)) / 100) * plotH;
                  accY -= segH;
                  if (segH <= 0.5) return null;
                  return (
                    <rect
                      key={sIdx}
                      x={x}
                      y={accY}
                      width={barW}
                      height={segH}
                      fill={seg.color}
                    />
                  );
                })}
                <text
                  x={cx}
                  y={padTop + plotH + 18}
                  textAnchor="middle"
                  className={`text-[10px] ${
                    isMean ? 'fill-[#661224] font-bold' : 'fill-stone-700 font-medium'
                  }`}
                >
                  {truncateLabel(row.label, 12)}
                </text>
                <text
                  x={cx}
                  y={padTop + plotH + 33}
                  textAnchor="middle"
                  className="fill-stone-400 text-[9px] font-mono"
                >
                  {(row.mps ?? 0).toFixed(1)}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
