import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChapterSummary, ProjectSummary } from '../types/dashboard';
import { apiFetch } from '../hooks/useContinuityActions';
import {
  PLOT_MECHANISM_PATTERN_TYPES,
  PLOT_MECHANISM_POSITION_OPTIONS,
  PLOT_MECHANISM_STRUCTURE_FIELDS,
  PlotMechanismCandidate,
  PlotMechanismDraft,
  PlotMechanismFilters,
  PlotMechanismSummary,
  buildPlotMechanismSummaryPath,
  buildPlotMechanismTrialFitRequest,
  filterPlotMechanismSummaries,
  optionValuesFromSummaries,
  plotMechanismCategoryLabel,
  plotMechanismCompleteness,
  plotMechanismDraftFromCandidate,
  plotMechanismDraftFromSummary,
  plotMechanismFilledParts,
  plotMechanismOutcomeLine,
  plotMechanismPositionLabel,
  plotMechanismPrimaryLine,
} from '../lib/plotMechanismPanelModel';

interface Props {
  selectedProject?: ProjectSummary;
  selectedProjectId: string;
  chapters: ChapterSummary[];
  selectedChapterId: string;
}

type SummaryResponse = {
  summaries: PlotMechanismSummary[];
  diagnostics?: {
    totalActive?: number;
    totalAvailable?: number;
    returned: number;
    capped: boolean;
    scope?: 'global';
  };
};

type CandidateResponse = {
  candidates: PlotMechanismCandidate[];
  diagnostics?: {
    totalActive?: number;
    totalAvailable?: number;
    returned: number;
    capped: boolean;
    scope?: 'global';
  };
};

const INITIAL_FILTERS: PlotMechanismFilters = {
  category: 'all',
  scene: 'all',
  position: 'all',
  minIntensity: 1,
  maxIntensity: 5,
};

export function PlotMechanismPanel({ selectedProject, selectedProjectId, chapters, selectedChapterId }: Props) {
  const [summaries, setSummaries] = useState<PlotMechanismSummary[]>([]);
  const [selectedMechanismId, setSelectedMechanismId] = useState('');
  const [filters, setFilters] = useState<PlotMechanismFilters>(INITIAL_FILTERS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [trialLoading, setTrialLoading] = useState(false);
  const [trialError, setTrialError] = useState('');
  const [trialResult, setTrialResult] = useState<CandidateResponse | null>(null);

  const loadSummaries = useCallback(async () => {
    if (!selectedProjectId) {
      setSummaries([]);
      setSelectedMechanismId('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const path = buildPlotMechanismSummaryPath(selectedProjectId, { limitPerCategory: 50, maxTotal: 500 });
      const result = await apiFetch<SummaryResponse>(path);
      setSummaries(result.summaries);
      setSelectedMechanismId((current) => current && result.summaries.some((item) => item.id === current)
        ? current
        : result.summaries[0]?.id ?? '');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载剧情机制库失败');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadSummaries();
  }, [loadSummaries]);

  const visibleSummaries = useMemo(() => filterPlotMechanismSummaries(summaries, filters), [summaries, filters]);
  const selectedChapter = useMemo(() => chapters.find((chapter) => chapter.id === selectedChapterId), [chapters, selectedChapterId]);
  const selectedSummary = useMemo(
    () => summaries.find((item) => item.id === selectedMechanismId) ?? visibleSummaries[0] ?? null,
    [selectedMechanismId, summaries, visibleSummaries],
  );
  const sceneOptions = useMemo(() => optionValuesFromSummaries(summaries, (item) => item.applicableScenes), [summaries]);
  const positionOptions = useMemo(() => optionValuesFromSummaries(summaries, (item) => item.bestPosition), [summaries]);

  const updateFilter = <K extends keyof PlotMechanismFilters>(key: K, value: PlotMechanismFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const handleTrialFit = async () => {
    setTrialLoading(true);
    setTrialError('');
    setTrialResult(null);

    try {
      const request = buildPlotMechanismTrialFitRequest(selectedProjectId, {
        category: filters.category,
        limit: 12,
      });
      const result = await apiFetch<CandidateResponse>(request.path, { method: request.method });
      setTrialResult(result);
    } catch (trialFitError) {
      setTrialError(trialFitError instanceof Error ? trialFitError.message : '试配失败');
    } finally {
      setTrialLoading(false);
    }
  };

  return (
    <article className="flex flex-col h-full" style={{ background: 'var(--bg-deep)' }}>
      <header className="flex items-center justify-between shrink-0" style={{ height: '3.5rem', background: 'var(--bg-editor-header)', padding: '0 2rem', borderBottom: '1px solid var(--border-light)', backdropFilter: 'blur(12px)', zIndex: 10 }}>
        <div className="flex items-center gap-3">
          <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#f59e0b', boxShadow: '0 0 10px rgba(245,158,11,0.45)' }} />
          <h1 className="text-lg font-bold text-heading">剧情机制库</h1>
          <span className="badge" style={{ background: 'rgba(245,158,11,0.12)', color: '#b7791f', border: 'none' }}>全局只读</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-xs font-medium" style={{ color: 'var(--text-dim)' }}>{selectedProject?.title ?? '未选择项目'}</div>
          <button type="button" className="btn-secondary" onClick={loadSummaries} disabled={loading} style={{ fontSize: '0.75rem' }}>刷新</button>
        </div>
      </header>

      <div className="grid flex-1 min-h-0" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(18rem, 1fr))', alignContent: 'start', gap: '1rem', padding: '1.25rem', overflow: 'auto' }}>
        <section className="panel flex flex-col min-h-0" style={{ overflow: 'hidden', borderRadius: '0.5rem', minHeight: '32rem' }}>
          <div className="p-4 shrink-0" style={{ borderBottom: '1px solid var(--border-dim)' }}>
            <div>
              <h2 className="text-base font-bold text-heading">全局机制</h2>
              <p className="text-xs" style={{ color: 'var(--text-dim)' }}>{visibleSummaries.length} / {summaries.length} 条 · 所有项目共享 · 只读参考</p>
            </div>
            <div className="mt-3 space-y-2">
              <input className="input-field" value={filters.query ?? ''} onChange={(event) => updateFilter('query', event.target.value)} placeholder="搜索名称、ID、场景、避坑" style={{ fontSize: '0.75rem', padding: '0.45rem 0.7rem' }} />
              <div className="grid grid-cols-2 gap-2">
                <SelectField value={filters.category ?? 'all'} onChange={(value) => updateFilter('category', value)} options={['all', ...PLOT_MECHANISM_PATTERN_TYPES]} labelForOption={categoryFilterLabel} />
                <SelectField value={filters.scene ?? 'all'} onChange={(value) => updateFilter('scene', value)} options={['all', ...sceneOptions]} labelForOption={sceneFilterLabel} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <SelectField value={filters.position ?? 'all'} onChange={(value) => updateFilter('position', value)} options={['all', ...positionOptions, ...PLOT_MECHANISM_POSITION_OPTIONS]} labelForOption={positionFilterLabel} />
                <input className="input-field" value={filters.risk ?? ''} onChange={(event) => updateFilter('risk', event.target.value)} placeholder="风险词" style={{ fontSize: '0.75rem', padding: '0.45rem 0.7rem' }} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumberSelect value={filters.minIntensity ?? 1} onChange={(value) => updateFilter('minIntensity', value)} />
                <NumberSelect value={filters.maxIntensity ?? 5} onChange={(value) => updateFilter('maxIntensity', value)} />
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-0" style={{ overflowY: 'auto' }}>
            {loading ? (
              <div className="p-4 text-sm" style={{ color: 'var(--text-dim)' }}>加载中...</div>
            ) : error ? (
              <div className="m-4 text-xs" style={{ color: 'var(--status-err)', background: 'var(--status-err-bg)', borderRadius: '0.5rem', padding: '0.6rem' }}>{error}</div>
            ) : visibleSummaries.length === 0 ? (
              <div className="p-4 text-sm" style={{ color: 'var(--text-dim)' }}>当前筛选下没有机制</div>
            ) : (
              <div className="space-y-2 p-3">
                {visibleSummaries.map((summary) => (
                  <MechanismListItem
                    key={summary.id}
                    summary={summary}
                    active={selectedSummary?.id === summary.id}
                    onClick={() => setSelectedMechanismId(summary.id)}
                  />
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="panel flex flex-col min-h-0" style={{ overflow: 'hidden', borderRadius: '0.5rem', minHeight: '32rem' }}>
          <div className="shrink-0 p-4" style={{ borderBottom: '1px solid var(--border-dim)' }}>
            <h2 className="text-base font-bold text-heading">机制详情</h2>
            <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>内置机制只给 LLM 参考，后续生成会改写进本章因果链，不直接复制成正文。</p>
          </div>

          <div className="flex-1 min-h-0 p-4" style={{ overflowY: 'auto' }}>
            {selectedSummary ? (
              <MechanismDetail summary={selectedSummary} />
            ) : (
              <div className="text-sm" style={{ color: 'var(--text-dim)' }}>请选择一个机制</div>
            )}
          </div>
        </section>

        <section className="panel flex flex-col min-h-0" style={{ overflow: 'hidden', borderRadius: '0.5rem', minHeight: '32rem' }}>
          <div className="p-4 shrink-0" style={{ borderBottom: '1px solid var(--border-dim)' }}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-heading">试配当前章</h2>
                <p className="text-xs" style={{ color: 'var(--text-dim)' }}>{selectedChapter ? `第 ${selectedChapter.chapterNo} 章 · ${selectedChapter.title ?? '未命名'} · 只读候选` : '未选择章节'}</p>
              </div>
              <button type="button" className="btn-secondary" onClick={handleTrialFit} disabled={trialLoading || !selectedProjectId}>{trialLoading ? '试配中...' : '只读试配'}</button>
            </div>
          </div>

          <div className="flex-1 min-h-0 p-4" style={{ overflowY: 'auto' }}>
            {trialError ? (
              <div className="text-xs" style={{ color: 'var(--status-err)', background: 'var(--status-err-bg)', borderRadius: '0.5rem', padding: '0.6rem' }}>{trialError}</div>
            ) : null}
            {trialResult ? (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <Stat label="全局可用" value={trialResult.diagnostics?.totalAvailable ?? trialResult.diagnostics?.totalActive ?? trialResult.candidates.length} />
                  <Stat label="返回数" value={trialResult.diagnostics?.returned ?? trialResult.candidates.length} />
                  <Stat label="已截断" value={trialResult.diagnostics?.capped ? '是' : '否'} />
                </div>
                <div className="space-y-2">
                  {trialResult.candidates.length ? trialResult.candidates.map((item) => (
                    <CandidateCard key={item.id} candidate={item} />
                  )) : (
                    <div className="text-sm" style={{ color: 'var(--text-dim)' }}>当前筛选下没有候选</div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {visibleSummaries.slice(0, 5).map((summary) => (
                  <MechanismListItem key={summary.id} summary={summary} active={selectedSummary?.id === summary.id} onClick={() => setSelectedMechanismId(summary.id)} compact />
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </article>
  );
}

function MechanismListItem({ summary, active, compact, onClick }: { summary: PlotMechanismSummary; active: boolean; compact?: boolean; onClick: () => void }) {
  const draft = plotMechanismDraftFromSummary(summary);
  const outcome = plotMechanismOutcomeLine(draft);
  return (
    <button type="button" onClick={onClick} className="w-full text-left" style={{ border: `1px solid ${active ? '#f59e0b' : 'var(--border-dim)'}`, background: active ? 'rgba(245,158,11,0.12)' : 'var(--bg-card)', borderRadius: '0.5rem', padding: compact ? '0.7rem' : '0.85rem', cursor: 'pointer' }}>
      <div className="flex items-center justify-between gap-3">
        <strong className="text-sm truncate" style={{ color: 'var(--text-main)' }}>{summary.name}</strong>
        <span className="badge" style={{ fontSize: '0.62rem' }}>{summary.sourceTrace.scope === 'global' ? '全局' : summary.sourceTrace.scope}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <span className="badge" style={{ fontSize: '0.62rem' }}>{plotMechanismCategoryLabel(summary.patternType)}</span>
        {draft.targetMood.slice(0, 2).map((mood) => <span key={mood} className="badge" style={{ fontSize: '0.62rem' }}>{mood}</span>)}
      </div>
      <p className="mt-2 text-xs" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}><span style={{ color: 'var(--text-dim)' }}>机制：</span>{plotMechanismPrimaryLine(draft)}</p>
      {outcome ? <p className="mt-1 text-xs" style={{ color: 'var(--text-dim)', lineHeight: 1.5 }}><span style={{ color: 'var(--text-muted)' }}>回收：</span>{outcome}</p> : null}
      {!compact ? <MechanismPartChips draft={draft} /> : null}
    </button>
  );
}

function MechanismDetail({ summary }: { summary: PlotMechanismSummary }) {
  const draft = plotMechanismDraftFromSummary(summary);
  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-heading">{summary.name}</h3>
            <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>{summary.id}</p>
          </div>
          <span className="badge" style={{ fontSize: '0.68rem' }}>{plotMechanismCategoryLabel(summary.patternType)}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1">
          {summary.applicableScenes.slice(0, 8).map((scene) => <span key={scene} className="badge" style={{ fontSize: '0.62rem' }}>{scene}</span>)}
        </div>
      </div>

      <div style={{ border: '1px solid var(--border-dim)', borderRadius: '0.5rem', background: 'rgba(120,113,108,0.06)', padding: '0.75rem' }}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-heading">机制拆解</div>
            <div className="text-xs mt-1" style={{ color: 'var(--text-dim)', lineHeight: 1.45 }}>LLM 会把这些因果段改写进当前章节，不直接当模板复制。</div>
          </div>
          <MechanismCompleteness draft={draft} />
        </div>
      </div>

      <MechanismBreakdown draft={draft} />

      <div className="grid grid-cols-2 gap-3">
        <ReadOnlyList title="适用位置" values={draft.bestPosition.map(plotMechanismPositionLabel)} />
        <ReadOnlyList title="目标情绪" values={draft.targetMood} />
      </div>
      <ReadOnlyList title="避坑边界" values={draft.avoid} />
    </div>
  );
}

function CandidateCard({ candidate }: { candidate: PlotMechanismCandidate }) {
  const draft = plotMechanismDraftFromCandidate(candidate);
  return (
    <div style={{ border: '1px solid var(--border-dim)', borderRadius: '0.5rem', padding: '0.85rem', background: 'var(--bg-card)' }}>
      <div className="flex items-center justify-between gap-3">
        <strong className="text-sm" style={{ color: 'var(--text-main)' }}>{candidate.name}</strong>
        <span className="badge" style={{ fontSize: '0.62rem' }}>{plotMechanismCategoryLabel(candidate.patternType)}</span>
      </div>
      <p className="mt-2 text-xs" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}><span style={{ color: 'var(--text-dim)' }}>机制：</span>{plotMechanismPrimaryLine(draft)}</p>
      <MechanismBreakdown draft={draft} compact />
      <div className="mt-2 flex flex-wrap gap-1">
        {candidate.applicableScenes.slice(0, 4).map((scene) => <span key={scene} className="badge" style={{ fontSize: '0.62rem' }}>{scene}</span>)}
      </div>
    </div>
  );
}

function MechanismCompleteness({ draft }: { draft: PlotMechanismDraft }) {
  const completeness = plotMechanismCompleteness(draft);
  return (
    <span className="badge" style={{ background: 'rgba(245,158,11,0.12)', color: '#b7791f', border: 'none', fontSize: '0.7rem' }}>
      {completeness.filled}/{completeness.total} 已具备
    </span>
  );
}

function MechanismPartChips({ draft }: { draft: PlotMechanismDraft }) {
  const filled = new Set(plotMechanismFilledParts(draft));
  const completeness = plotMechanismCompleteness(draft);
  const filledFields = PLOT_MECHANISM_STRUCTURE_FIELDS.filter((field) => filled.has(field.key));
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      <span className="badge" style={{ fontSize: '0.62rem', background: 'rgba(120,113,108,0.08)', color: 'var(--text-dim)', border: '1px solid var(--border-dim)' }}>
        完整度 {completeness.filled}/{completeness.total}
      </span>
      {filledFields.slice(0, 3).map((field) => (
        <span
          key={field.key}
          className="badge"
          title={field.hint}
          style={{
            fontSize: '0.62rem',
            background: 'rgba(245,158,11,0.14)',
            color: '#b7791f',
            border: '1px solid rgba(245,158,11,0.28)',
          }}
        >
          {field.shortLabel} {field.label}
        </span>
      ))}
    </div>
  );
}

function MechanismBreakdown({ draft, compact }: { draft: PlotMechanismDraft; compact?: boolean }) {
  const visibleFields = PLOT_MECHANISM_STRUCTURE_FIELDS.filter((field) => {
    const value = draft[field.key];
    return Array.isArray(value) ? value.length > 0 : Boolean(value);
  }).slice(0, compact ? 4 : PLOT_MECHANISM_STRUCTURE_FIELDS.length);
  if (!visibleFields.length) return null;
  return (
    <div className="space-y-2">
      {visibleFields.map((field) => {
        const value = draft[field.key];
        const text = Array.isArray(value) ? value.join('、') : value;
        return (
          <div key={field.key} style={{ borderBottom: '1px solid var(--border-dim)', paddingBottom: '0.55rem' }}>
            <div className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>{field.label}</div>
            <div className="text-xs mt-1" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>{text}</div>
          </div>
        );
      })}
    </div>
  );
}

function ReadOnlyList({ title, values }: { title: string; values: string[] }) {
  return (
    <div style={{ border: '1px solid var(--border-dim)', borderRadius: '0.5rem', padding: '0.75rem', background: 'var(--bg-card)' }}>
      <div className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>{title}</div>
      <div className="mt-2 flex flex-wrap gap-1">
        {values.length ? values.map((value) => <span key={value} className="badge" style={{ fontSize: '0.62rem' }}>{value}</span>) : <span className="text-xs" style={{ color: 'var(--text-dim)' }}>无</span>}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat-card" style={{ borderRadius: '0.5rem' }}>
      <div className="stat-card__label" style={{ fontSize: '0.62rem' }}>{label}</div>
      <div className="stat-card__value" style={{ fontSize: '1rem' }}>{value}</div>
    </div>
  );
}

function SelectField({ value, options, onChange, labelForOption = identityLabel }: { value: string; options: string[]; onChange: (value: string) => void; labelForOption?: (value: string) => string }) {
  const uniqueOptions = Array.from(new Set(options.filter(Boolean)));
  return (
    <select className="input-field" value={value} onChange={(event) => onChange(event.target.value)} style={{ fontSize: '0.75rem', padding: '0.45rem 0.7rem' }}>
      {uniqueOptions.map((option) => <option key={option} value={option}>{labelForOption(option)}</option>)}
    </select>
  );
}

function NumberSelect({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <select className="input-field" value={value} onChange={(event) => onChange(Number(event.target.value))} style={{ fontSize: '0.75rem', padding: '0.45rem 0.7rem' }}>
      {[1, 2, 3, 4, 5].map((option) => <option key={option} value={option}>强度 {option}</option>)}
    </select>
  );
}

function categoryFilterLabel(value: string): string {
  return value === 'all' ? '全部分类' : plotMechanismCategoryLabel(value);
}

function sceneFilterLabel(value: string): string {
  return value === 'all' ? '全部场景' : value;
}

function positionFilterLabel(value: string): string {
  return value === 'all' ? '全部位置' : plotMechanismPositionLabel(value);
}

function identityLabel(value: string): string {
  return value;
}
