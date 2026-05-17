import React, { useEffect, useMemo, useState } from 'react';
import { ChapterPattern, ChapterSummary, ProjectSummary } from '../types/dashboard';
import { apiFetch, useChapterPatternActions } from '../hooks/useContinuityActions';
import {
  PLOT_MECHANISM_PATTERN_TYPES,
  PLOT_MECHANISM_POSITION_OPTIONS,
  PLOT_MECHANISM_STATUS_OPTIONS,
  PLOT_MECHANISM_STRUCTURE_FIELDS,
  PlotMechanismDraft,
  PlotMechanismFilters,
  buildPlotMechanismPayload,
  buildPlotMechanismTrialFitRequest,
  createEmptyPlotMechanismDraft,
  filterPlotMechanisms,
  isPlotMechanismPattern,
  optionValues,
  plotMechanismCategoryLabel,
  plotMechanismCompleteness,
  plotMechanismDraftFromPattern,
  plotMechanismFilledParts,
  plotMechanismOutcomeLine,
  plotMechanismPositionLabel,
  plotMechanismPrimaryLine,
  plotMechanismStatusLabel,
} from '../lib/plotMechanismPanelModel';

interface Props {
  selectedProject?: ProjectSummary;
  selectedProjectId: string;
  chapters: ChapterSummary[];
  selectedChapterId: string;
}

type PlotMechanismCandidate = {
  id: string;
  patternType: string;
  name: string;
  applicableScenes: string[];
  structure: Record<string, unknown>;
  pacingAdvice: Record<string, unknown>;
  emotionalAdvice: Record<string, unknown>;
  conflictAdvice: Record<string, unknown>;
  sourceTrace?: Record<string, unknown>;
};

type CandidateResponse = {
  candidates: PlotMechanismCandidate[];
  diagnostics?: {
    totalActive: number;
    returned: number;
    capped: boolean;
  };
};

const INITIAL_FILTERS: PlotMechanismFilters = {
  status: 'all',
  category: 'all',
  tag: 'all',
  scene: 'all',
  position: 'all',
  minIntensity: 1,
  maxIntensity: 5,
};

export function PlotMechanismPanel({ selectedProject, selectedProjectId, chapters, selectedChapterId }: Props) {
  const [editingPattern, setEditingPattern] = useState<ChapterPattern | null>(null);
  const [draft, setDraft] = useState<PlotMechanismDraft>(() => createEmptyPlotMechanismDraft());
  const [filters, setFilters] = useState<PlotMechanismFilters>(INITIAL_FILTERS);
  const [localError, setLocalError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [trialLoading, setTrialLoading] = useState(false);
  const [trialError, setTrialError] = useState('');
  const [trialResult, setTrialResult] = useState<CandidateResponse | null>(null);

  const {
    chapterPatterns,
    loading,
    formLoading,
    error,
    setError,
    loadChapterPatterns,
    createChapterPattern,
    updateChapterPattern,
    deleteChapterPattern,
  } = useChapterPatternActions(selectedProjectId);

  useEffect(() => {
    if (selectedProjectId) void loadChapterPatterns();
  }, [loadChapterPatterns, selectedProjectId]);

  const plotMechanisms = useMemo(() => chapterPatterns.filter(isPlotMechanismPattern), [chapterPatterns]);
  const visiblePatterns = useMemo(() => filterPlotMechanisms(chapterPatterns, filters), [chapterPatterns, filters]);
  const selectedChapter = useMemo(() => chapters.find((chapter) => chapter.id === selectedChapterId), [chapters, selectedChapterId]);
  const tagOptions = useMemo(() => optionValues(plotMechanisms, (item) => item.tags), [plotMechanisms]);
  const sceneOptions = useMemo(() => optionValues(plotMechanisms, (item) => item.applicableScenes), [plotMechanisms]);
  const positionOptions = useMemo(() => optionValues(plotMechanisms, (item) => item.bestPosition), [plotMechanisms]);

  const resetForm = () => {
    setEditingPattern(null);
    setDraft(createEmptyPlotMechanismDraft());
    setLocalError('');
    setSuccessMessage('');
    setError('');
  };

  const openEdit = (pattern: ChapterPattern) => {
    setEditingPattern(pattern);
    setDraft(plotMechanismDraftFromPattern(pattern));
    setLocalError('');
    setSuccessMessage('');
    setError('');
  };

  const updateDraft = <K extends keyof PlotMechanismDraft>(key: K, value: PlotMechanismDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setSuccessMessage('');
  };

  const updateFilter = <K extends keyof PlotMechanismFilters>(key: K, value: PlotMechanismFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const handleSubmit = async () => {
    setLocalError('');
    setSuccessMessage('');

    let payload;
    try {
      payload = buildPlotMechanismPayload(draft);
    } catch (validationError) {
      setLocalError(validationError instanceof Error ? validationError.message : '剧情机制结构校验失败');
      return;
    }

    const ok = editingPattern
      ? await updateChapterPattern(editingPattern.id, payload)
      : await createChapterPattern(payload);
    if (!ok) return;

    await loadChapterPatterns();
    resetForm();
    setSuccessMessage(editingPattern ? '剧情机制已更新' : '剧情机制已创建');
  };

  const handleArchive = async (pattern: ChapterPattern) => {
    setLocalError('');
    setSuccessMessage('');
    const ok = await updateChapterPattern(pattern.id, { status: 'archived' });
    if (!ok) return;

    await loadChapterPatterns();
    if (editingPattern?.id === pattern.id) resetForm();
    setSuccessMessage('剧情机制已归档');
  };

  const handleDelete = async (pattern: ChapterPattern) => {
    if (!window.confirm(`删除剧情机制「${pattern.name}」？`)) return;

    setLocalError('');
    setSuccessMessage('');
    const ok = await deleteChapterPattern(pattern.id);
    if (!ok) return;

    await loadChapterPatterns();
    if (editingPattern?.id === pattern.id) resetForm();
    setSuccessMessage('剧情机制已删除');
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
          <span className="badge" style={{ background: 'rgba(245,158,11,0.12)', color: '#b7791f', border: 'none' }}>计划资产</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-xs font-medium" style={{ color: 'var(--text-dim)' }}>{selectedProject?.title ?? '未选择项目'}</div>
          <button type="button" className="btn-secondary" onClick={loadChapterPatterns} disabled={loading || formLoading} style={{ fontSize: '0.75rem' }}>刷新</button>
        </div>
      </header>

      <div className="grid flex-1 min-h-0" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(18rem, 1fr))', alignContent: 'start', gap: '1rem', padding: '1.25rem', overflow: 'auto' }}>
        <section className="panel flex flex-col min-h-0" style={{ overflow: 'hidden', borderRadius: '0.5rem', minHeight: '32rem' }}>
          <div className="p-4 shrink-0" style={{ borderBottom: '1px solid var(--border-dim)' }}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-heading">机制卡片</h2>
                <p className="text-xs" style={{ color: 'var(--text-dim)' }}>{visiblePatterns.length} / {plotMechanisms.length} 条 · 启用后可被挑选</p>
              </div>
              <button type="button" className="btn-secondary" onClick={resetForm} disabled={formLoading}>新建</button>
            </div>
            <div className="mt-3 space-y-2">
              <input className="input-field" value={filters.query ?? ''} onChange={(event) => updateFilter('query', event.target.value)} placeholder="搜索名称、标签、场景" style={{ fontSize: '0.75rem', padding: '0.45rem 0.7rem' }} />
              <div className="grid grid-cols-2 gap-2">
                <SelectField value={filters.status ?? 'all'} onChange={(value) => updateFilter('status', value)} options={['all', ...PLOT_MECHANISM_STATUS_OPTIONS]} labelForOption={statusFilterLabel} />
                <SelectField value={filters.category ?? 'all'} onChange={(value) => updateFilter('category', value)} options={['all', ...PLOT_MECHANISM_PATTERN_TYPES]} labelForOption={categoryFilterLabel} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <SelectField value={filters.tag ?? 'all'} onChange={(value) => updateFilter('tag', value)} options={['all', ...tagOptions]} labelForOption={tagFilterLabel} />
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
            ) : visiblePatterns.length === 0 ? (
              <div className="p-4 text-sm" style={{ color: 'var(--text-dim)' }}>暂无剧情机制</div>
            ) : (
              <div className="space-y-2 p-3">
                {visiblePatterns.map((pattern) => (
                  <MechanismListItem
                    key={pattern.id}
                    pattern={pattern}
                    active={editingPattern?.id === pattern.id}
                    onClick={() => openEdit(pattern)}
                  />
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="panel flex flex-col min-h-0" style={{ overflow: 'hidden', borderRadius: '0.5rem', minHeight: '32rem' }}>
          <div className="flex items-center justify-between shrink-0 p-4" style={{ borderBottom: '1px solid var(--border-dim)' }}>
            <div>
              <h2 className="text-base font-bold text-heading">{editingPattern ? '编辑剧情机制' : '新建剧情机制'}</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>把桥段拆成触发、升级、转折和回收，供细纲/CraftBrief 选择使用</p>
            </div>
            {editingPattern ? (
              <div className="flex items-center gap-2">
                {editingPattern.status !== 'archived' ? <button type="button" className="btn-secondary" onClick={() => handleArchive(editingPattern)} disabled={formLoading}>归档</button> : null}
                <button type="button" className="btn-danger" onClick={() => handleDelete(editingPattern)} disabled={formLoading}>删除</button>
              </div>
            ) : null}
          </div>

          <div className="flex-1 min-h-0 p-4 space-y-3" style={{ overflowY: 'auto' }}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="分类">
                <SelectField value={draft.patternType} onChange={(value) => updateDraft('patternType', value)} options={[...PLOT_MECHANISM_PATTERN_TYPES]} labelForOption={plotMechanismCategoryLabel} />
              </Field>
              <Field label="状态">
                <SelectField value={draft.status} onChange={(value) => updateDraft('status', value)} options={[...PLOT_MECHANISM_STATUS_OPTIONS]} labelForOption={plotMechanismStatusLabel} />
              </Field>
            </div>

            <Field label="名称">
              <input className="input-field" value={draft.name} onChange={(event) => updateDraft('name', event.target.value)} />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <ListField label="标签" value={draft.tags} onChange={(value) => updateDraft('tags', value)} placeholder="线索, 反转" />
              <ListField label="适用场景" value={draft.applicableScenes} onChange={(value) => updateDraft('applicableScenes', value)} placeholder="章节中段, 揭示" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <ListField label="适用位置" value={draft.bestPosition} onChange={(value) => updateDraft('bestPosition', value)} placeholder="中段, 高潮" />
              <Field label="强度">
                <input className="input-field" type="number" min={1} max={5} value={draft.intensity} onChange={(event) => updateDraft('intensity', Number(event.target.value))} />
              </Field>
            </div>

            <div style={{ border: '1px solid var(--border-dim)', borderRadius: '0.5rem', background: 'rgba(120,113,108,0.06)', padding: '0.75rem' }}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-heading">机制拆解</div>
                  <div className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>越完整，LLM 越容易判断何时使用、怎么落到本章因果链</div>
                </div>
                <MechanismCompleteness draft={draft} />
              </div>
            </div>

            <Field label="机制概况" hint="一句话说清这个机制让局面发生什么变化。">
              <textarea className="input-field" value={draft.premise} onChange={(event) => updateDraft('premise', event.target.value)} style={textareaStyle} />
            </Field>
            <Field label="触发条件" hint="什么时候可以用它，通常由什么事件、压力或人物动作触发。">
              <textarea className="input-field" value={draft.trigger} onChange={(event) => updateDraft('trigger', event.target.value)} style={textareaStyle} />
            </Field>
            <Field label="升级方式" hint="触发后，压力、代价、误会或危险如何变大。">
              <textarea className="input-field" value={draft.escalation} onChange={(event) => updateDraft('escalation', event.target.value)} style={textareaStyle} />
            </Field>
            <Field label="转折点" hint="信息、关系、局势或目标如何翻面，避免只写氛围。">
              <textarea className="input-field" value={draft.turn} onChange={(event) => updateDraft('turn', event.target.value)} style={textareaStyle} />
            </Field>
            <Field label="回收结果" hint="本章留下什么不可逆结果，或把什么压力交给下一章。">
              <textarea className="input-field" value={draft.payoff} onChange={(event) => updateDraft('payoff', event.target.value)} style={textareaStyle} />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <ListField label="避坑边界" value={draft.avoid} onChange={(value) => updateDraft('avoid', value)} placeholder="廉价反转, 模板笑点" />
              <ListField label="目标情绪" value={draft.targetMood} onChange={(value) => updateDraft('targetMood', value)} placeholder="悬疑, 搞笑" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="风险">
                <textarea className="input-field" value={draft.tonalRisk} onChange={(event) => updateDraft('tonalRisk', event.target.value)} style={textareaStyle} />
              </Field>
              <Field label="压力源">
                <textarea className="input-field" value={draft.pressureSource} onChange={(event) => updateDraft('pressureSource', event.target.value)} style={textareaStyle} />
              </Field>
            </div>

            <Field label="备注">
              <textarea className="input-field" value={draft.notes} onChange={(event) => updateDraft('notes', event.target.value)} style={textareaStyle} />
            </Field>

            {(localError || error) ? (
              <div className="text-xs" style={{ color: 'var(--status-err)', background: 'var(--status-err-bg)', borderRadius: '0.5rem', padding: '0.6rem' }}>{localError || error}</div>
            ) : null}
            {successMessage ? (
              <div className="text-xs" style={{ color: '#10b981', background: 'rgba(16,185,129,0.1)', borderRadius: '0.5rem', padding: '0.6rem' }}>{successMessage}</div>
            ) : null}
          </div>

          <div className="flex justify-end gap-3 shrink-0 p-4" style={{ borderTop: '1px solid var(--border-dim)' }}>
            <button type="button" className="btn-secondary" onClick={resetForm} disabled={formLoading}>重置</button>
            <button type="button" className="btn" onClick={handleSubmit} disabled={formLoading}>{formLoading ? '保存中...' : '保存'}</button>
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
                  <Stat label="已启用" value={trialResult.diagnostics?.totalActive ?? trialResult.candidates.length} />
                  <Stat label="返回数" value={trialResult.diagnostics?.returned ?? trialResult.candidates.length} />
                  <Stat label="已截断" value={trialResult.diagnostics?.capped ? '是' : '否'} />
                </div>
                <div className="space-y-2">
                  {trialResult.candidates.length ? trialResult.candidates.map((item) => (
                    <CandidateCard key={item.id} candidate={item} />
                  )) : (
                    <div className="text-sm" style={{ color: 'var(--text-dim)' }}>当前筛选下没有已启用候选</div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {visiblePatterns.slice(0, 5).map((pattern) => (
                  <MechanismListItem key={pattern.id} pattern={pattern} active={false} onClick={() => openEdit(pattern)} compact />
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </article>
  );
}

const textareaStyle: React.CSSProperties = { minHeight: '4.5rem', resize: 'vertical', fontSize: '0.78rem', lineHeight: 1.55 };

function MechanismListItem({ pattern, active, compact, onClick }: { pattern: ChapterPattern; active: boolean; compact?: boolean; onClick: () => void }) {
  const draft = plotMechanismDraftFromPattern(pattern);
  const outcome = plotMechanismOutcomeLine(draft);
  return (
    <button type="button" onClick={onClick} className="w-full text-left" style={{ border: `1px solid ${active ? '#f59e0b' : 'var(--border-dim)'}`, background: active ? 'rgba(245,158,11,0.12)' : 'var(--bg-card)', borderRadius: '0.5rem', padding: compact ? '0.7rem' : '0.85rem', cursor: 'pointer' }}>
      <div className="flex items-center justify-between gap-3">
        <strong className="text-sm truncate" style={{ color: 'var(--text-main)' }}>{pattern.name}</strong>
        <span className="badge" style={{ background: pattern.status === 'active' ? 'rgba(16,185,129,0.14)' : 'rgba(100,116,139,0.16)', color: pattern.status === 'active' ? '#34d399' : 'var(--text-dim)', fontSize: '0.62rem' }}>{plotMechanismStatusLabel(pattern.status)}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <span className="badge" style={{ fontSize: '0.62rem' }}>{plotMechanismCategoryLabel(pattern.patternType)}</span>
        {draft.tags.slice(0, 3).map((tag) => <span key={tag} className="badge" style={{ fontSize: '0.62rem' }}>{tag}</span>)}
      </div>
      <p className="mt-2 text-xs" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}><span style={{ color: 'var(--text-dim)' }}>机制：</span>{plotMechanismPrimaryLine(draft)}</p>
      {outcome ? <p className="mt-1 text-xs" style={{ color: 'var(--text-dim)', lineHeight: 1.5 }}><span style={{ color: 'var(--text-muted)' }}>回收：</span>{outcome}</p> : null}
      {!compact ? <MechanismPartChips draft={draft} /> : null}
    </button>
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
      <MechanismBreakdown draft={draft} />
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
      {completeness.filled}/{completeness.total} 已填写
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
          已写 {field.shortLabel} {field.label}
        </span>
      ))}
    </div>
  );
}

function MechanismBreakdown({ draft }: { draft: PlotMechanismDraft }) {
  const visibleFields = PLOT_MECHANISM_STRUCTURE_FIELDS.filter((field) => {
    const value = draft[field.key];
    return Array.isArray(value) ? value.length > 0 : Boolean(value);
  }).slice(0, 4);
  if (!visibleFields.length) return null;
  return (
    <div className="mt-2 space-y-1">
      {visibleFields.map((field) => {
        const value = draft[field.key];
        const text = Array.isArray(value) ? value.join('、') : value;
        return (
          <div key={field.key} className="text-xs" style={{ color: 'var(--text-dim)', lineHeight: 1.45 }}>
            <span style={{ color: 'var(--text-muted)' }}>{field.label}：</span>{text}
          </div>
        );
      })}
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

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-bold mb-1" style={{ color: 'var(--text-muted)' }}>{label}</span>
      {hint ? <span className="block text-xs mb-1" style={{ color: 'var(--text-dim)', lineHeight: 1.45 }}>{hint}</span> : null}
      {children}
    </label>
  );
}

function ListField({ label, value, placeholder, onChange }: { label: string; value: string[]; placeholder?: string; onChange: (value: string[]) => void }) {
  return (
    <Field label={label}>
      <input className="input-field" value={value.join(', ')} onChange={(event) => onChange(parseCsvList(event.target.value))} placeholder={placeholder} />
    </Field>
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

function parseCsvList(value: string): string[] {
  return Array.from(new Set(value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean)));
}

function plotMechanismDraftFromCandidate(candidate: PlotMechanismCandidate): PlotMechanismDraft {
  const stringField = (record: Record<string, unknown>, key: string) => (typeof record[key] === 'string' ? String(record[key]).trim() : '');
  const stringArrayField = (record: Record<string, unknown>, key: string) => Array.isArray(record[key])
    ? (record[key] as unknown[]).map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
    : [];
  return {
    patternType: candidate.patternType,
    name: candidate.name,
    status: 'active',
    applicableScenes: candidate.applicableScenes,
    tags: [],
    bestPosition: stringArrayField(candidate.pacingAdvice, 'bestPosition'),
    intensity: Number(candidate.pacingAdvice.intensity) || 3,
    premise: stringField(candidate.structure, 'premise') || stringField(candidate.structure, 'mechanism'),
    trigger: stringField(candidate.structure, 'trigger'),
    escalation: stringField(candidate.structure, 'escalation'),
    turn: stringField(candidate.structure, 'turn'),
    payoff: stringField(candidate.structure, 'payoff'),
    avoid: [...stringArrayField(candidate.structure, 'avoid'), ...stringArrayField(candidate.conflictAdvice, 'avoid')],
    targetMood: stringArrayField(candidate.emotionalAdvice, 'targetMood'),
    tonalRisk: stringField(candidate.emotionalAdvice, 'tonalRisk'),
    pressureSource: stringField(candidate.conflictAdvice, 'pressureSource'),
    notes: '',
    metadata: {},
  };
}

function statusFilterLabel(value: string): string {
  return value === 'all' ? '全部状态' : plotMechanismStatusLabel(value);
}

function categoryFilterLabel(value: string): string {
  return value === 'all' ? '全部分类' : plotMechanismCategoryLabel(value);
}

function tagFilterLabel(value: string): string {
  return value === 'all' ? '全部标签' : value;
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
