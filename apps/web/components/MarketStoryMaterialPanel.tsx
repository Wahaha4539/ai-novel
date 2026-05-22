import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ChapterSummary, ComparableWork, DeconstructionNote, MarketSnapshot, ProjectSummary, StoryMaterial, VolumeSummary } from '../types/dashboard';
import { useMarketStoryMaterialActions } from '../hooks/useMarketStoryMaterialActions';
import type { AgentPageContext } from '../hooks/useAgentRun';
import { getCreativeDocumentExtension, uploadCreativeDocument } from '../lib/uploadCreativeDocument';
import type { AgentCreativeDocumentAttachment, AgentCreativeDocumentExtension } from '../types/agent-attachment';
import {
  buildAutoDeconstructionAgentRequest,
  buildStoryMaterialAdaptAgentRequest,
  buildStoryMaterialFilterOptions,
  buildStoryMaterialPreviewAgentRequest,
  buildComparableWorkPayload,
  buildDeconstructionNotePayload,
  buildMarketSnapshotPayload,
  buildStoryMaterialPayload,
  comparableWorkToForm,
  extractDeconstructionReviewState,
  filterStoryMaterials,
  formatJson,
  marketSnapshotToForm,
  summarizeStoryMaterialStructure,
  type StoryMaterialFilters,
} from '../lib/marketStoryMaterialPanelModel';

type TabId = 'market' | 'notes' | 'materials';

interface Props {
  selectedProject?: ProjectSummary;
  selectedProjectId: string;
  volumes?: VolumeSummary[];
  chapters?: ChapterSummary[];
  selectedVolumeId?: string;
  selectedChapterId?: string;
  onStartAgentRequest?: (request: { message: string; pageContext: AgentPageContext; attachments?: AgentCreativeDocumentAttachment[] }) => void;
}

type DeconstructionFileUploadState = {
  id: string;
  fileName: string;
  extension?: AgentCreativeDocumentExtension;
  size?: number;
  status: 'uploading' | 'uploaded' | 'failed';
  error?: string;
  attachment?: AgentCreativeDocumentAttachment;
};

const DECONSTRUCTION_FILE_ACCEPT = '.md,.txt,text/markdown,text/plain';

const TAB_ITEMS: Array<{ id: TabId; label: string; accent: string }> = [
  { id: 'market', label: '市场观察', accent: '#38bdf8' },
  { id: 'notes', label: '拆文笔记', accent: '#f59e0b' },
  { id: 'materials', label: '故事素材库', accent: '#22c55e' },
];

const INITIAL_MARKET_FORM = {
  platformTarget: '',
  genreTagsText: '',
  queryScopeText: '{}',
  summary: '',
  status: 'active',
};

const INITIAL_WORK_FORM = {
  marketSnapshotId: '',
  title: '',
  authorName: '',
  platform: '',
  genreTagsText: '',
  wordCountRange: '',
  heatSignalsText: '{}',
  userNotes: '',
  status: 'active',
};

const INITIAL_NOTE_FORM = {
  comparableWorkId: '',
  title: '',
  noteType: 'plot_unit',
  chapterRangeText: '{}',
  content: '',
  extractedSignalsText: '{}',
  status: 'draft',
};

const INITIAL_MATERIAL_FORM = {
  materialType: 'plot_unit',
  title: '',
  platformTarget: '',
  genreTagsText: '',
  summary: '',
  structureText: '{}',
  fitCriteriaText: '{}',
  risksText: '[]',
  sourceNoteIdsText: '',
  status: 'active',
};

export function MarketStoryMaterialPanel({ selectedProject, selectedProjectId, volumes = [], chapters = [], selectedVolumeId = '', selectedChapterId = '', onStartAgentRequest }: Props) {
  const [activeTab, setActiveTab] = useState<TabId>('market');
  const [marketForm, setMarketForm] = useState(INITIAL_MARKET_FORM);
  const [workForm, setWorkForm] = useState(INITIAL_WORK_FORM);
  const [noteForm, setNoteForm] = useState(INITIAL_NOTE_FORM);
  const [materialForm, setMaterialForm] = useState(INITIAL_MATERIAL_FORM);
  const [selectedMarketSnapshotId, setSelectedMarketSnapshotId] = useState('');
  const [editingMarketSnapshotId, setEditingMarketSnapshotId] = useState('');
  const [editingComparableWorkId, setEditingComparableWorkId] = useState('');
  const [deconstructionFile, setDeconstructionFile] = useState<DeconstructionFileUploadState | null>(null);
  const [localError, setLocalError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [searchText, setSearchText] = useState('');

  const actions = useMarketStoryMaterialActions(selectedProjectId);
  const loading = actions.marketSnapshots.loading || actions.comparableWorks.loading || actions.deconstructionNotes.loading || actions.storyMaterials.loading;
  const formLoading = actions.marketSnapshots.formLoading || actions.comparableWorks.formLoading || actions.deconstructionNotes.formLoading || actions.storyMaterials.formLoading;
  const error = actions.marketSnapshots.error || actions.comparableWorks.error || actions.deconstructionNotes.error || actions.storyMaterials.error;

  useEffect(() => {
    if (selectedProjectId) {
      void actions.loadAll();
    }
    // loadAll is composed from resource hooks and intentionally runs when the project changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId]);

  const workById = useMemo(() => new Map(actions.comparableWorks.items.map((work) => [work.id, work])), [actions.comparableWorks.items]);
  const noteById = useMemo(() => new Map(actions.deconstructionNotes.items.map((note) => [note.id, note])), [actions.deconstructionNotes.items]);
  const selectedMarketSnapshot = useMemo(
    () => actions.marketSnapshots.items.find((snapshot) => snapshot.id === selectedMarketSnapshotId) ?? actions.marketSnapshots.items[0],
    [actions.marketSnapshots.items, selectedMarketSnapshotId],
  );
  const selectedSnapshotWorks = useMemo(
    () => selectedMarketSnapshot ? actions.comparableWorks.items.filter((work) => work.marketSnapshotId === selectedMarketSnapshot.id) : [],
    [actions.comparableWorks.items, selectedMarketSnapshot],
  );
  const selectedChapter = useMemo(
    () => chapters.find((chapter) => chapter.id === selectedChapterId),
    [chapters, selectedChapterId],
  );
  const selectedVolume = useMemo(
    () => volumes.find((volume) => volume.id === (selectedVolumeId || selectedChapter?.volumeId || '')),
    [selectedChapter?.volumeId, selectedVolumeId, volumes],
  );

  useEffect(() => {
    if (!selectedMarketSnapshotId && actions.marketSnapshots.items[0]) {
      setSelectedMarketSnapshotId(actions.marketSnapshots.items[0].id);
    }
  }, [actions.marketSnapshots.items, selectedMarketSnapshotId]);

  const visibleSnapshots = useMemo(() => filterRows(actions.marketSnapshots.items, searchText, (item) => [
    item.platformTarget,
    item.summary,
    ...asStringArray(item.genreTags),
  ]), [actions.marketSnapshots.items, searchText]);

  const visibleWorks = useMemo(() => filterRows(actions.comparableWorks.items, searchText, (item) => [
    item.title,
    item.authorName,
    item.platform,
    item.userNotes,
    ...asStringArray(item.genreTags),
  ]), [actions.comparableWorks.items, searchText]);

  const visibleNotes = useMemo(() => filterRows(actions.deconstructionNotes.items, searchText, (item) => [
    item.title,
    item.noteType,
    item.content,
  ]), [actions.deconstructionNotes.items, searchText]);

  const visibleMaterials = useMemo(() => filterRows(actions.storyMaterials.items, searchText, (item) => [
    item.title,
    item.materialType,
    item.platformTarget,
    item.summary,
    ...asStringArray(item.genreTags),
  ]), [actions.storyMaterials.items, searchText]);

  const clearMessages = () => {
    setLocalError('');
    setSuccessMessage('');
  };

  const handleCreateMarketSnapshot = async () => {
    clearMessages();
    try {
      const payload = buildMarketSnapshotPayload(marketForm);
      const ok = editingMarketSnapshotId
        ? await actions.marketSnapshots.update(editingMarketSnapshotId, payload)
        : await actions.marketSnapshots.create(payload);
      if (!ok) return;
      setMarketForm(INITIAL_MARKET_FORM);
      await actions.marketSnapshots.load();
      if (editingMarketSnapshotId) {
        setSelectedMarketSnapshotId(editingMarketSnapshotId);
      }
      setEditingMarketSnapshotId('');
      setSuccessMessage(editingMarketSnapshotId ? '市场观察已更新。' : '市场观察已保存。');
    } catch (formError) {
      setLocalError(formError instanceof Error ? formError.message : '市场观察表单错误。');
    }
  };

  const handleCreateComparableWork = async () => {
    clearMessages();
    try {
      const payload = buildComparableWorkPayload(workForm);
      const ok = editingComparableWorkId
        ? await actions.comparableWorks.update(editingComparableWorkId, payload)
        : await actions.comparableWorks.create(payload);
      if (!ok) return;
      setWorkForm(INITIAL_WORK_FORM);
      await actions.comparableWorks.load();
      setEditingComparableWorkId('');
      setSuccessMessage(editingComparableWorkId ? '竞品元信息已更新。' : '竞品元信息已保存。');
    } catch (formError) {
      setLocalError(formError instanceof Error ? formError.message : '竞品元信息表单错误。');
    }
  };

  const handleCreateDeconstructionNote = async () => {
    clearMessages();
    try {
      const ok = await actions.deconstructionNotes.create(buildDeconstructionNotePayload(noteForm));
      if (!ok) return;
      setNoteForm(INITIAL_NOTE_FORM);
      await actions.deconstructionNotes.load();
      setSuccessMessage('拆文笔记已保存。');
    } catch (formError) {
      setLocalError(formError instanceof Error ? formError.message : '拆文笔记表单错误。');
    }
  };

  const handleCreateStoryMaterial = async () => {
    clearMessages();
    try {
      const ok = await actions.storyMaterials.create(buildStoryMaterialPayload(materialForm));
      if (!ok) return;
      setMaterialForm(INITIAL_MATERIAL_FORM);
      await actions.storyMaterials.load();
      setSuccessMessage('故事素材已保存。');
    } catch (formError) {
      setLocalError(formError instanceof Error ? formError.message : '故事素材表单错误。');
    }
  };

  const handleSelectDeconstructionFile = async (file: File) => {
    clearMessages();
    const extension = getCreativeDocumentExtension(file.name);
    if (extension !== 'md' && extension !== 'txt') {
      setLocalError('自动拆文文件暂支持 .txt / .md；docx 或 pdf 请先转成文本后上传。');
      return;
    }

    const localId = `mdsm-file-${Date.now().toString(36)}`;
    setDeconstructionFile({
      id: localId,
      fileName: file.name,
      extension,
      size: file.size,
      status: 'uploading',
    });

    try {
      const attachment = await uploadCreativeDocument(file);
      setDeconstructionFile({
        id: localId,
        fileName: attachment.fileName,
        extension: attachment.extension,
        size: attachment.size,
        status: 'uploaded',
        attachment,
      });
      setSuccessMessage(`文件 ${attachment.fileName} 已上传，可直接自动拆文。`);
    } catch (uploadError) {
      const message = uploadError instanceof Error ? uploadError.message : '文件上传失败，请稍后重试。';
      setDeconstructionFile((current) => current?.id === localId ? { ...current, status: 'failed', error: message } : current);
      setLocalError(message);
    }
  };

  return (
    <article className="flex flex-col h-full" style={{ background: 'var(--bg-deep)' }}>
      <header className="flex items-center justify-between shrink-0" style={{ height: '3.5rem', background: 'var(--bg-editor-header)', padding: '0 2rem', borderBottom: '1px solid var(--border-light)', backdropFilter: 'blur(12px)', zIndex: 10 }}>
        <div className="flex items-center gap-3">
          <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#38bdf8', boxShadow: '0 0 10px rgba(56,189,248,0.45)' }} />
          <h1 className="text-lg font-bold text-heading">市场拆文素材</h1>
          <span className="badge" style={{ background: 'rgba(56,189,248,0.12)', color: '#7dd3fc', border: 'none' }}>私人工具</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-xs font-medium" style={{ color: 'var(--text-dim)' }}>{selectedProject?.title ?? '未选择项目'}</div>
          <button type="button" className="btn-secondary" onClick={actions.loadAll} disabled={loading || formLoading} style={{ fontSize: '0.75rem' }}>刷新</button>
        </div>
      </header>

      <div className="shrink-0" style={{ padding: '0.85rem 1.5rem', borderBottom: '1px solid var(--border-dim)', background: 'var(--bg-card)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {TAB_ITEMS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setActiveTab(tab.id);
                  clearMessages();
                }}
                style={{
                  borderColor: activeTab === tab.id ? tab.accent : 'var(--border-dim)',
                  background: activeTab === tab.id ? `${tab.accent}22` : 'transparent',
                  color: activeTab === tab.id ? tab.accent : 'var(--text-muted)',
                  fontSize: '0.76rem',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <input
            className="input-field"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder="搜索平台、作品、笔记或素材"
            style={{ width: 'min(22rem, 100%)', fontSize: '0.75rem', padding: '0.45rem 0.75rem' }}
          />
        </div>
        <p className="mt-2 text-xs" style={{ color: 'var(--text-dim)', lineHeight: 1.55 }}>
          可粘贴正文、笔记或市场记录，系统会自动整理成拆文笔记和抽象素材；你不用反复填写来源说明或校验备注。
        </p>
      </div>

      {(localError || error || successMessage) ? (
        <div className="shrink-0" style={{ padding: '0.7rem 1.5rem', borderBottom: '1px solid var(--border-dim)' }}>
          {localError || error ? (
            <div className="text-xs" style={{ color: 'var(--status-err)', background: 'var(--status-err-bg)', borderRadius: '0.5rem', padding: '0.6rem' }}>{localError || error}</div>
          ) : (
            <div className="text-xs" style={{ color: '#34d399', background: 'rgba(16,185,129,0.1)', borderRadius: '0.5rem', padding: '0.6rem' }}>{successMessage}</div>
          )}
        </div>
      ) : null}

      <div className="flex-1 min-h-0" style={{ overflow: 'auto', padding: '1.25rem 1.5rem' }}>
        {activeTab === 'market' ? (
          <MarketTab
            snapshots={visibleSnapshots}
            works={visibleWorks}
            marketForm={marketForm}
            workForm={workForm}
            setMarketForm={setMarketForm}
            setWorkForm={setWorkForm}
            onCreateMarketSnapshot={handleCreateMarketSnapshot}
            onCreateComparableWork={handleCreateComparableWork}
            selectedSnapshot={selectedMarketSnapshot}
            selectedSnapshotWorks={selectedSnapshotWorks}
            editingMarketSnapshotId={editingMarketSnapshotId}
            editingComparableWorkId={editingComparableWorkId}
            onSelectSnapshot={(snapshot) => setSelectedMarketSnapshotId(snapshot.id)}
            onEditSnapshot={(snapshot) => {
              clearMessages();
              setActiveTab('market');
              setEditingMarketSnapshotId(snapshot.id);
              setMarketForm(marketSnapshotToForm(snapshot));
              setSelectedMarketSnapshotId(snapshot.id);
            }}
            onCancelEditSnapshot={() => {
              setEditingMarketSnapshotId('');
              setMarketForm(INITIAL_MARKET_FORM);
            }}
            onEditWork={(work) => {
              clearMessages();
              setActiveTab('market');
              setEditingComparableWorkId(work.id);
              setWorkForm(comparableWorkToForm(work));
              if (work.marketSnapshotId) setSelectedMarketSnapshotId(work.marketSnapshotId);
            }}
            onCancelEditWork={() => {
              setEditingComparableWorkId('');
              setWorkForm(INITIAL_WORK_FORM);
            }}
            onArchiveSnapshot={async (id) => {
              clearMessages();
              const ok = await actions.marketSnapshots.archive(id);
              if (ok) {
                await actions.marketSnapshots.load();
                setSuccessMessage('市场观察已归档。');
              }
            }}
            onArchiveWork={async (id) => {
              clearMessages();
              const ok = await actions.comparableWorks.archive(id);
              if (ok) {
                await actions.comparableWorks.load();
                setSuccessMessage('竞品元信息已归档。');
              }
            }}
            loading={formLoading}
          />
        ) : activeTab === 'notes' ? (
          <NotesTab
            notes={visibleNotes}
            works={actions.comparableWorks.items}
            workById={workById}
            form={noteForm}
            setForm={setNoteForm}
            deconstructionFile={deconstructionFile}
            onSelectDeconstructionFile={handleSelectDeconstructionFile}
            onRemoveDeconstructionFile={() => setDeconstructionFile(null)}
            onCreate={handleCreateDeconstructionNote}
            onStartAutoDeconstruction={onStartAgentRequest ? () => {
              clearMessages();
              try {
                onStartAgentRequest?.(buildAutoDeconstructionAgentRequest(noteForm, deconstructionFile?.status === 'uploaded' ? deconstructionFile.attachment : undefined));
              } catch (formError) {
                setLocalError(formError instanceof Error ? formError.message : '自动拆文请求错误。');
              }
            } : undefined}
            onStartStoryMaterialPreview={(note) => onStartAgentRequest?.(buildStoryMaterialPreviewAgentRequest(note))}
            onArchive={async (id) => {
              clearMessages();
              const ok = await actions.deconstructionNotes.archive(id);
              if (ok) {
                await actions.deconstructionNotes.load();
                setSuccessMessage('拆文笔记已归档。');
              }
            }}
            loading={formLoading}
          />
        ) : (
          <MaterialsTab
            materials={visibleMaterials}
            notes={actions.deconstructionNotes.items}
            noteById={noteById}
            selectedVolume={selectedVolume}
            selectedChapter={selectedChapter}
            form={materialForm}
            setForm={setMaterialForm}
            onCreate={handleCreateStoryMaterial}
            onStartMaterialAdapt={(material) => onStartAgentRequest?.(buildStoryMaterialAdaptAgentRequest(material, {
              volumeId: selectedVolume?.id,
              volumeNo: selectedVolume?.volumeNo,
              volumeTitle: selectedVolume?.title,
              chapterId: selectedChapter?.id,
              chapterNo: selectedChapter?.chapterNo,
              chapterTitle: selectedChapter?.title,
            }))}
            onArchive={async (id) => {
              clearMessages();
              const ok = await actions.storyMaterials.archive(id);
              if (ok) {
                await actions.storyMaterials.load();
                setSuccessMessage('故事素材已归档。');
              }
            }}
            loading={formLoading}
          />
        )}
      </div>
    </article>
  );
}

function MarketTab({
  snapshots,
  works,
  marketForm,
  workForm,
  setMarketForm,
  setWorkForm,
  onCreateMarketSnapshot,
  onCreateComparableWork,
  selectedSnapshot,
  selectedSnapshotWorks,
  editingMarketSnapshotId,
  editingComparableWorkId,
  onSelectSnapshot,
  onEditSnapshot,
  onCancelEditSnapshot,
  onEditWork,
  onCancelEditWork,
  onArchiveSnapshot,
  onArchiveWork,
  loading,
}: {
  snapshots: MarketSnapshot[];
  works: ComparableWork[];
  marketForm: typeof INITIAL_MARKET_FORM;
  workForm: typeof INITIAL_WORK_FORM;
  setMarketForm: React.Dispatch<React.SetStateAction<typeof INITIAL_MARKET_FORM>>;
  setWorkForm: React.Dispatch<React.SetStateAction<typeof INITIAL_WORK_FORM>>;
  onCreateMarketSnapshot: () => void;
  onCreateComparableWork: () => void;
  selectedSnapshot?: MarketSnapshot;
  selectedSnapshotWorks: ComparableWork[];
  editingMarketSnapshotId: string;
  editingComparableWorkId: string;
  onSelectSnapshot: (snapshot: MarketSnapshot) => void;
  onEditSnapshot: (snapshot: MarketSnapshot) => void;
  onCancelEditSnapshot: () => void;
  onEditWork: (work: ComparableWork) => void;
  onCancelEditWork: () => void;
  onArchiveSnapshot: (id: string) => void | Promise<void>;
  onArchiveWork: (id: string) => void | Promise<void>;
  loading: boolean;
}) {
  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(22rem, 0.95fr) minmax(24rem, 1.25fr)', gap: '1rem', alignItems: 'start' }}>
      <section className="panel p-4" style={{ borderRadius: '0.5rem' }}>
        <h2 className="text-base font-bold text-heading">{editingMarketSnapshotId ? '编辑市场观察' : '录入市场观察'}</h2>
        <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>保存平台、题材、字数范围和观察摘要，后续可交给 Agent 自动整理。</p>
        <div className="mt-4 space-y-3">
          <Field label="平台目标">
            <input className="input-field" value={marketForm.platformTarget} onChange={(event) => setMarketForm((current) => ({ ...current, platformTarget: event.target.value }))} placeholder="起点 / 番茄 / 七猫" />
          </Field>
          <Field label="题材标签">
            <input className="input-field" value={marketForm.genreTagsText} onChange={(event) => setMarketForm((current) => ({ ...current, genreTagsText: event.target.value }))} placeholder="玄幻, 升级, 群像" />
          </Field>
          <Field label="观察条件 JSON">
            <textarea className="input-field font-mono" value={marketForm.queryScopeText} onChange={(event) => setMarketForm((current) => ({ ...current, queryScopeText: event.target.value }))} style={{ minHeight: '5.5rem', resize: 'vertical', fontSize: '0.76rem' }} />
          </Field>
          <Field label="观察摘要">
            <textarea className="input-field" value={marketForm.summary} onChange={(event) => setMarketForm((current) => ({ ...current, summary: event.target.value }))} style={{ minHeight: '5rem', resize: 'vertical' }} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={onCreateMarketSnapshot} disabled={loading}>{editingMarketSnapshotId ? '更新市场观察' : '保存市场观察'}</button>
            {editingMarketSnapshotId ? <button type="button" className="btn-secondary" onClick={onCancelEditSnapshot} disabled={loading}>取消编辑</button> : null}
          </div>
        </div>

        <div className="mt-5" style={{ borderTop: '1px solid var(--border-dim)', paddingTop: '1rem' }}>
          <h2 className="text-base font-bold text-heading">{editingComparableWorkId ? '编辑竞品元信息' : '录入竞品元信息'}</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>只记录书名、公开元信息和用户笔记。</p>
          <div className="mt-4 space-y-3">
            <Field label="挂载市场观察">
              <select className="input-field" value={workForm.marketSnapshotId} onChange={(event) => setWorkForm((current) => ({ ...current, marketSnapshotId: event.target.value }))}>
                <option value="">不挂载</option>
                {snapshots.map((snapshot) => (
                  <option key={snapshot.id} value={snapshot.id}>{snapshot.platformTarget} · {snapshot.summary?.slice(0, 24) || snapshot.id}</option>
                ))}
              </select>
            </Field>
            <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <Field label="作品标题">
                <input className="input-field" value={workForm.title} onChange={(event) => setWorkForm((current) => ({ ...current, title: event.target.value }))} />
              </Field>
              <Field label="作者">
                <input className="input-field" value={workForm.authorName} onChange={(event) => setWorkForm((current) => ({ ...current, authorName: event.target.value }))} />
              </Field>
            </div>
            <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <Field label="平台">
                <input className="input-field" value={workForm.platform} onChange={(event) => setWorkForm((current) => ({ ...current, platform: event.target.value }))} />
              </Field>
              <Field label="字数区间">
                <input className="input-field" value={workForm.wordCountRange} onChange={(event) => setWorkForm((current) => ({ ...current, wordCountRange: event.target.value }))} />
              </Field>
            </div>
            <Field label="题材标签">
              <input className="input-field" value={workForm.genreTagsText} onChange={(event) => setWorkForm((current) => ({ ...current, genreTagsText: event.target.value }))} />
            </Field>
            <Field label="热度信号 JSON">
              <textarea className="input-field font-mono" value={workForm.heatSignalsText} onChange={(event) => setWorkForm((current) => ({ ...current, heatSignalsText: event.target.value }))} style={{ minHeight: '5rem', resize: 'vertical', fontSize: '0.76rem' }} />
            </Field>
            <Field label="用户笔记">
              <textarea className="input-field" value={workForm.userNotes} onChange={(event) => setWorkForm((current) => ({ ...current, userNotes: event.target.value }))} style={{ minHeight: '5rem', resize: 'vertical' }} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <button className="btn" onClick={onCreateComparableWork} disabled={loading}>{editingComparableWorkId ? '更新竞品元信息' : '保存竞品元信息'}</button>
              {editingComparableWorkId ? <button type="button" className="btn-secondary" onClick={onCancelEditWork} disabled={loading}>取消编辑</button> : null}
            </div>
          </div>
        </div>
      </section>

      <section className="grid" style={{ gap: '1rem' }}>
        <MarketSnapshotDetail snapshot={selectedSnapshot} works={selectedSnapshotWorks} onEditSnapshot={onEditSnapshot} onEditWork={onEditWork} />
        <ResourceList
          title="市场观察"
          count={snapshots.length}
          emptyText="暂无市场观察"
          rows={snapshots}
          render={(snapshot) => (
            <ResourceCard
              key={snapshot.id}
              title={snapshot.platformTarget}
              status={snapshot.status}
              onSelect={() => onSelectSnapshot(snapshot)}
              onEdit={() => onEditSnapshot(snapshot)}
              onArchive={snapshot.status !== 'archived' ? () => onArchiveSnapshot(snapshot.id) : undefined}
            >
              <ChipRow values={asStringArray(snapshot.genreTags)} />
              {snapshot.summary ? <p className="text-xs mt-2" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>{snapshot.summary}</p> : null}
              <JsonBlock title="观察条件" value={snapshot.queryScope} />
            </ResourceCard>
          )}
        />
        <ResourceList
          title="竞品元信息"
          count={works.length}
          emptyText="暂无竞品元信息"
          rows={works}
          render={(work) => (
            <ResourceCard
              key={work.id}
              title={work.title}
              status={work.status}
              onEdit={() => onEditWork(work)}
              onArchive={work.status !== 'archived' ? () => onArchiveWork(work.id) : undefined}
            >
              <ChipRow values={[work.platform, work.wordCountRange, work.marketSnapshotId ? '已挂载市场观察' : undefined, ...asStringArray(work.genreTags)].filter((item): item is string => Boolean(item))} />
              {work.userNotes ? <p className="text-xs mt-2" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>{work.userNotes}</p> : null}
              <JsonBlock title="热度信号" value={work.heatSignals} />
            </ResourceCard>
          )}
        />
      </section>
    </div>
  );
}

function MarketSnapshotDetail({
  snapshot,
  works,
  onEditSnapshot,
  onEditWork,
}: {
  snapshot?: MarketSnapshot;
  works: ComparableWork[];
  onEditSnapshot: (snapshot: MarketSnapshot) => void;
  onEditWork: (work: ComparableWork) => void;
}) {
  if (!snapshot) {
    return (
      <section className="panel p-4" style={{ borderRadius: '0.5rem' }}>
        <h2 className="text-base font-bold text-heading">市场观察详情</h2>
        <p className="text-sm mt-2" style={{ color: 'var(--text-dim)' }}>暂无可查看的市场观察。</p>
      </section>
    );
  }
  return (
    <section className="panel p-4" style={{ borderRadius: '0.5rem', borderColor: 'rgba(56,189,248,0.28)' }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-heading">市场观察详情</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>竞品元信息可以挂在这次观察下，用来保持同一组市场信号的关联关系。</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => onEditSnapshot(snapshot)} style={{ fontSize: '0.7rem' }}>编辑观察</button>
      </div>
      <div className="mt-3" style={{ border: '1px solid var(--border-dim)', borderRadius: '0.5rem', padding: '0.85rem', background: 'var(--bg-card)' }}>
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-sm" style={{ color: 'var(--text-main)' }}>{snapshot.platformTarget}</strong>
          <ChipRow values={asStringArray(snapshot.genreTags)} />
          <span className="badge" style={{ fontSize: '0.62rem' }}>{snapshot.status}</span>
        </div>
        {snapshot.summary ? <p className="text-xs mt-2" style={{ color: 'var(--text-main)', lineHeight: 1.6 }}>{snapshot.summary}</p> : null}
        <div className="mt-3 grid" style={{ gap: '0.75rem' }}>
          <JsonBlock title="观察条件" value={snapshot.queryScope} />
        </div>
      </div>
      <div className="mt-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-heading">挂载竞品元信息</h3>
          <span className="badge" style={{ fontSize: '0.62rem' }}>{works.length} 本</span>
        </div>
        <div className="mt-2 grid" style={{ gap: '0.55rem' }}>
          {works.length ? works.map((work) => (
            <div key={work.id} className="flex items-start justify-between gap-3" style={{ border: '1px solid var(--border-dim)', borderRadius: '0.45rem', padding: '0.65rem', background: 'rgba(120,113,108,0.06)' }}>
              <div>
                <div className="text-xs font-bold" style={{ color: 'var(--text-main)' }}>{work.title}</div>
                <div className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>{[work.platform, work.wordCountRange].filter(Boolean).join(' · ') || '未补平台/字数'}</div>
              </div>
              <button type="button" className="btn-secondary" onClick={() => onEditWork(work)} style={{ fontSize: '0.68rem', padding: '0.28rem 0.5rem' }}>编辑</button>
            </div>
          )) : <div className="text-xs" style={{ color: 'var(--text-dim)' }}>还没有竞品元信息挂在这次观察下。</div>}
        </div>
      </div>
    </section>
  );
}

function NotesTab({
  notes,
  works,
  workById,
  form,
  setForm,
  deconstructionFile,
  onSelectDeconstructionFile,
  onRemoveDeconstructionFile,
  onCreate,
  onStartAutoDeconstruction,
  onStartStoryMaterialPreview,
  onArchive,
  loading,
}: {
  notes: DeconstructionNote[];
  works: ComparableWork[];
  workById: Map<string, ComparableWork>;
  form: typeof INITIAL_NOTE_FORM;
  setForm: React.Dispatch<React.SetStateAction<typeof INITIAL_NOTE_FORM>>;
  deconstructionFile?: DeconstructionFileUploadState | null;
  onSelectDeconstructionFile?: (file: File) => void | Promise<void>;
  onRemoveDeconstructionFile?: () => void;
  onCreate: () => void;
  onStartAutoDeconstruction?: () => void;
  onStartStoryMaterialPreview?: (note: DeconstructionNote) => void;
  onArchive: (id: string) => void | Promise<void>;
  loading: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileUploading = deconstructionFile?.status === 'uploading';
  const canStartAutoDeconstruction = Boolean(onStartAutoDeconstruction && (form.content.trim() || deconstructionFile?.status === 'uploaded') && !fileUploading);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await onSelectDeconstructionFile?.(file);
  };

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(22rem, 0.9fr) minmax(24rem, 1.2fr)', gap: '1rem', alignItems: 'start' }}>
      <section className="panel p-4" style={{ borderRadius: '0.5rem' }}>
        <h2 className="text-base font-bold text-heading">拆文笔记</h2>
        <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>可直接粘贴正文或笔记，让 Agent 自动拆成结构化素材。</p>
        <div className="mt-4 space-y-3">
          <Field label="关联竞品">
            <select className="input-field" value={form.comparableWorkId} onChange={(event) => setForm((current) => ({ ...current, comparableWorkId: event.target.value }))}>
              <option value="">不关联</option>
              {works.map((work) => <option key={work.id} value={work.id}>{work.title}</option>)}
            </select>
          </Field>
          <div className="grid" style={{ gridTemplateColumns: '1fr 10rem', gap: '0.75rem' }}>
            <Field label="标题">
              <input className="input-field" value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} />
            </Field>
            <Field label="类型">
              <input className="input-field" value={form.noteType} onChange={(event) => setForm((current) => ({ ...current, noteType: event.target.value }))} />
            </Field>
          </div>
          <Field label="章节范围 JSON">
            <textarea className="input-field font-mono" value={form.chapterRangeText} onChange={(event) => setForm((current) => ({ ...current, chapterRangeText: event.target.value }))} style={{ minHeight: '4.5rem', resize: 'vertical', fontSize: '0.76rem' }} />
          </Field>
          <Field label="原始笔记">
            <textarea className="input-field" value={form.content} onChange={(event) => setForm((current) => ({ ...current, content: event.target.value }))} style={{ minHeight: '9rem', resize: 'vertical' }} />
          </Field>
          <Field label="上传正文文件">
            <input
              ref={fileInputRef}
              type="file"
              accept={DECONSTRUCTION_FILE_ACCEPT}
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading || fileUploading || !onSelectDeconstructionFile}
                style={{ fontSize: '0.72rem', padding: '0.42rem 0.7rem' }}
              >
                {fileUploading ? '上传中…' : '选择 .txt / .md'}
              </button>
              {deconstructionFile ? (
                <div className="flex flex-wrap items-center gap-2" style={{ minWidth: 0 }}>
                  <span className="badge" title={deconstructionFile.fileName} style={{ maxWidth: '16rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {deconstructionFile.fileName} · {uploadStatusLabel(deconstructionFile.status)}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onRemoveDeconstructionFile}
                    disabled={loading || fileUploading || !onRemoveDeconstructionFile}
                    style={{ fontSize: '0.68rem', padding: '0.3rem 0.5rem' }}
                  >
                    移除
                  </button>
                </div>
              ) : (
                <span className="text-xs" style={{ color: 'var(--text-dim)' }}>支持 UTF-8 文本和 Markdown。</span>
              )}
            </div>
            {deconstructionFile?.status === 'failed' && deconstructionFile.error ? (
              <div className="text-xs mt-2" style={{ color: 'var(--status-err)' }}>{deconstructionFile.error}</div>
            ) : null}
          </Field>
          <Field label="结构化摘录 JSON">
            <textarea className="input-field font-mono" value={form.extractedSignalsText} onChange={(event) => setForm((current) => ({ ...current, extractedSignalsText: event.target.value }))} style={{ minHeight: '7rem', resize: 'vertical', fontSize: '0.76rem' }} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={onCreate} disabled={loading}>保存拆文笔记</button>
            <button
              type="button"
              className="btn-secondary"
              onClick={onStartAutoDeconstruction}
              disabled={loading || !canStartAutoDeconstruction}
              title={canStartAutoDeconstruction ? '进入 Agent 工作台，自动拆文并生成 StoryMaterial 预览' : '先粘贴正文、笔记或上传 .txt/.md 文件'}
            >
              AI 自动拆文
            </button>
          </div>
        </div>
      </section>

      <ResourceList
        title="拆文笔记"
        count={notes.length}
        emptyText="暂无拆文笔记"
        rows={notes}
        render={(note) => {
          const reviewState = extractDeconstructionReviewState(note);
          const canStartPreview = !!onStartStoryMaterialPreview && note.status !== 'archived' && !reviewState.rejected;
          return (
            <ResourceCard
              key={note.id}
              title={note.title}
              status={reviewState.rejected ? `${note.status} / rejected` : note.status}
              onArchive={note.status !== 'archived' ? () => onArchive(note.id) : undefined}
              tone={reviewState.rejected ? 'danger' : undefined}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ChipRow values={[note.noteType, note.comparableWorkId ? workById.get(note.comparableWorkId)?.title : undefined].filter((item): item is string => Boolean(item))} />
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => onStartStoryMaterialPreview?.(note)}
                  disabled={!canStartPreview}
                  title={reviewState.rejected ? '该拆文笔记未通过结构化校验，不能作为写入候选继续推进。' : '进入 Agent 工作台生成并校验 StoryMaterial 预览'}
                  style={{ fontSize: '0.68rem', padding: '0.32rem 0.55rem', opacity: canStartPreview ? 1 : 0.48 }}
                >
                  生成素材预览
                </button>
              </div>
              <div className="mt-3 grid" style={{ gap: '0.75rem' }}>
                <PanelSlice title="原始笔记" text={note.content} />
                <JsonBlock title="结构化摘录 / 抽象信号" value={note.extractedSignals} />
                <RubricStatusBlock reviewState={reviewState} />
              </div>
            </ResourceCard>
          );
        }}
      />
    </div>
  );
}

function MaterialsTab({
  materials,
  notes,
  noteById,
  selectedVolume,
  selectedChapter,
  form,
  setForm,
  onCreate,
  onStartMaterialAdapt,
  onArchive,
  loading,
}: {
  materials: StoryMaterial[];
  notes: DeconstructionNote[];
  noteById: Map<string, DeconstructionNote>;
  selectedVolume?: VolumeSummary;
  selectedChapter?: ChapterSummary;
  form: typeof INITIAL_MATERIAL_FORM;
  setForm: React.Dispatch<React.SetStateAction<typeof INITIAL_MATERIAL_FORM>>;
  onCreate: () => void;
  onStartMaterialAdapt?: (material: StoryMaterial) => void;
  onArchive: (id: string) => void | Promise<void>;
  loading: boolean;
}) {
  const [filters, setFilters] = useState<StoryMaterialFilters>({});
  const filterOptions = useMemo(() => buildStoryMaterialFilterOptions(materials), [materials]);
  const filteredMaterials = useMemo(() => filterStoryMaterials(materials, filters), [filters, materials]);
  const hasAdaptTarget = !!selectedChapter || !!selectedVolume;

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(22rem, 0.9fr) minmax(24rem, 1.2fr)', gap: '1rem', alignItems: 'start' }}>
      <section className="panel p-4" style={{ borderRadius: '0.5rem' }}>
        <h2 className="text-base font-bold text-heading">录入故事素材</h2>
        <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>素材必须是抽象结构；不要录入可直接改名写正文的桥段。</p>
        <div className="mt-4 space-y-3">
          <div className="grid" style={{ gridTemplateColumns: '10rem 1fr', gap: '0.75rem' }}>
            <Field label="素材类型">
              <input className="input-field" value={form.materialType} onChange={(event) => setForm((current) => ({ ...current, materialType: event.target.value }))} />
            </Field>
            <Field label="标题">
              <input className="input-field" value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} />
            </Field>
          </div>
          <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <Field label="平台目标">
              <input className="input-field" value={form.platformTarget} onChange={(event) => setForm((current) => ({ ...current, platformTarget: event.target.value }))} />
            </Field>
            <Field label="题材标签">
              <input className="input-field" value={form.genreTagsText} onChange={(event) => setForm((current) => ({ ...current, genreTagsText: event.target.value }))} />
            </Field>
          </div>
          <Field label="关联拆文笔记 ID">
            <input className="input-field" value={form.sourceNoteIdsText} onChange={(event) => setForm((current) => ({ ...current, sourceNoteIdsText: event.target.value }))} placeholder={notes[0]?.id ?? '可留空，或用逗号分隔多个 note id'} />
          </Field>
          <Field label="素材摘要">
            <textarea className="input-field" value={form.summary} onChange={(event) => setForm((current) => ({ ...current, summary: event.target.value }))} style={{ minHeight: '4.75rem', resize: 'vertical' }} />
          </Field>
          <Field label="抽象结构 JSON">
            <textarea className="input-field font-mono" value={form.structureText} onChange={(event) => setForm((current) => ({ ...current, structureText: event.target.value }))} style={{ minHeight: '10rem', resize: 'vertical', fontSize: '0.76rem' }} />
          </Field>
          <Field label="适用条件 JSON">
            <textarea className="input-field font-mono" value={form.fitCriteriaText} onChange={(event) => setForm((current) => ({ ...current, fitCriteriaText: event.target.value }))} style={{ minHeight: '5rem', resize: 'vertical', fontSize: '0.76rem' }} />
          </Field>
          <button className="btn" onClick={onCreate} disabled={loading}>保存故事素材</button>
        </div>
      </section>

      <section className="grid" style={{ gap: '1rem' }}>
        <MaterialFilterBar
          filters={filters}
          options={filterOptions}
          selectedVolume={selectedVolume}
          selectedChapter={selectedChapter}
          onChange={setFilters}
        />
        <ResourceList
          title="故事素材库"
          count={filteredMaterials.length}
          emptyText="暂无匹配的故事素材"
          rows={filteredMaterials}
          render={(material) => {
            const structureSummary = summarizeStoryMaterialStructure(material.structure);
            return (
              <ResourceCard key={material.id} title={material.title} status={material.status} onArchive={material.status !== 'archived' ? () => onArchive(material.id) : undefined}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ChipRow values={[material.materialType, material.platformTarget, ...asStringArray(material.genreTags)].filter((item): item is string => Boolean(item))} />
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => onStartMaterialAdapt?.(material)}
                    disabled={!onStartMaterialAdapt || !hasAdaptTarget || material.status === 'archived'}
                    title={hasAdaptTarget ? '进入 Agent 工作台，只读试配到当前卷或章节' : '请先在左侧目录选择一个卷或章节'}
                    style={{ fontSize: '0.68rem', padding: '0.32rem 0.55rem' }}
                  >
                    只读试配
                  </button>
                </div>
                <p className="text-xs mt-2" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>{material.summary}</p>
                <div className="mt-3 grid" style={{ gap: '0.75rem' }}>
                  <StructureSummaryBlock rows={structureSummary} />
                  <JsonBlock title="适用条件" value={material.fitCriteria} />
                  <ReviewNoteList notes={material.risks} />
                  {material.sourceNoteIds.length ? (
                    <div className="flex flex-wrap gap-1">
                      {material.sourceNoteIds.map((id) => (
                        <span key={id} className="badge" title={noteById.get(id)?.title ?? id} style={{ fontSize: '0.62rem' }}>
                          note:{id.slice(0, 8)}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </ResourceCard>
            );
          }}
        />
      </section>
    </div>
  );
}

function MaterialFilterBar({
  filters,
  options,
  selectedVolume,
  selectedChapter,
  onChange,
}: {
  filters: StoryMaterialFilters;
  options: ReturnType<typeof buildStoryMaterialFilterOptions>;
  selectedVolume?: VolumeSummary;
  selectedChapter?: ChapterSummary;
  onChange: React.Dispatch<React.SetStateAction<StoryMaterialFilters>>;
}) {
  const targetText = selectedChapter
    ? `当前章节：第 ${selectedChapter.chapterNo} 章${selectedChapter.title ? ` · ${selectedChapter.title}` : ''}`
    : selectedVolume
      ? `当前卷：第 ${selectedVolume.volumeNo} 卷${selectedVolume.title ? ` · ${selectedVolume.title}` : ''}`
      : '未选择卷或章节';
  return (
    <section className="panel p-4" style={{ borderRadius: '0.5rem' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-heading">素材筛选</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-dim)' }}>{targetText}</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => onChange({})} style={{ fontSize: '0.68rem', padding: '0.32rem 0.55rem' }}>清空筛选</button>
      </div>
      <div className="mt-3 grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.65rem' }}>
        <SelectField label="类型" value={filters.materialType ?? ''} options={options.materialTypes} onChange={(value) => onChange((current) => ({ ...current, materialType: value || undefined }))} />
        <SelectField label="平台" value={filters.platformTarget ?? ''} options={options.platformTargets} onChange={(value) => onChange((current) => ({ ...current, platformTarget: value || undefined }))} />
        <SelectField label="题材" value={filters.genreTag ?? ''} options={options.genreTags} onChange={(value) => onChange((current) => ({ ...current, genreTag: value || undefined }))} />
        <SelectField label="状态" value={filters.status ?? ''} options={options.statuses} onChange={(value) => onChange((current) => ({ ...current, status: value || undefined }))} />
      </div>
    </section>
  );
}

function SelectField({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label className="block">
      <span className="block text-xs font-bold mb-1" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <select className="input-field" value={value} onChange={(event) => onChange(event.target.value)} style={{ fontSize: '0.72rem', padding: '0.42rem 0.55rem' }}>
        <option value="">全部</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

function StructureSummaryBlock({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <div style={{ border: '1px solid var(--border-dim)', borderRadius: '0.45rem', padding: '0.65rem', background: 'rgba(120,113,108,0.06)' }}>
      <div className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>结构摘要</div>
      {rows.length ? (
        <div className="mt-2 grid" style={{ gap: '0.42rem' }}>
          {rows.map((row) => (
            <div key={row.label} className="text-xs" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>
              <strong>{row.label}</strong>: {row.value}
            </div>
          ))}
        </div>
      ) : (
        <div className="text-xs mt-2" style={{ color: 'var(--text-dim)' }}>暂无可摘要的结构字段。</div>
      )}
    </div>
  );
}

function ReviewNoteList({ notes }: { notes: unknown[] }) {
  if (!notes.length) return null;
  return (
    <div style={{ border: '1px solid var(--border-dim)', borderRadius: '0.45rem', padding: '0.65rem', background: 'rgba(120,113,108,0.06)' }}>
      <div className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>校验备注</div>
      <div className="mt-2 grid" style={{ gap: '0.35rem' }}>
        {notes.map((note, index) => (
          <div key={`${index}-${formatRisk(note)}`} className="text-xs" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>{formatRisk(note)}</div>
        ))}
      </div>
    </div>
  );
}

function ResourceList<T>({ title, count, emptyText, rows, render }: { title: string; count: number; emptyText: string; rows: T[]; render: (row: T) => React.ReactNode }) {
  return (
    <section className="panel" style={{ borderRadius: '0.5rem', overflow: 'hidden' }}>
      <div className="flex items-center justify-between p-4" style={{ borderBottom: '1px solid var(--border-dim)' }}>
        <h2 className="text-base font-bold text-heading">{title}</h2>
        <span className="badge" style={{ fontSize: '0.64rem' }}>{count} 条</span>
      </div>
      <div className="p-3 space-y-2">
        {rows.length ? rows.map(render) : <div className="text-sm p-3" style={{ color: 'var(--text-dim)' }}>{emptyText}</div>}
      </div>
    </section>
  );
}

function ResourceCard({
  title,
  status,
  children,
  onSelect,
  onEdit,
  onArchive,
  tone,
}: {
  title: string;
  status: string;
  children: React.ReactNode;
  onSelect?: () => void | Promise<void>;
  onEdit?: () => void | Promise<void>;
  onArchive?: () => void | Promise<void>;
  tone?: 'danger';
}) {
  return (
    <div style={{ border: `1px solid ${tone === 'danger' ? 'rgba(248,113,113,0.55)' : 'var(--border-dim)'}`, borderRadius: '0.5rem', background: tone === 'danger' ? 'rgba(127,29,29,0.12)' : 'var(--bg-card)', padding: '0.9rem' }}>
      <div className="flex items-start justify-between gap-3">
        <strong className="text-sm" style={{ color: 'var(--text-main)', lineHeight: 1.35 }}>{title}</strong>
        <div className="flex items-center gap-2">
          <span className="badge" style={{ fontSize: '0.62rem', color: tone === 'danger' ? '#fecaca' : undefined, borderColor: tone === 'danger' ? 'rgba(248,113,113,0.45)' : undefined }}>{status}</span>
          {onSelect ? <button type="button" className="btn-secondary" onClick={onSelect} style={{ fontSize: '0.68rem', padding: '0.3rem 0.5rem' }}>详情</button> : null}
          {onEdit ? <button type="button" className="btn-secondary" onClick={onEdit} style={{ fontSize: '0.68rem', padding: '0.3rem 0.5rem' }}>编辑</button> : null}
          {onArchive ? <button type="button" className="btn-secondary" onClick={onArchive} style={{ fontSize: '0.68rem', padding: '0.3rem 0.5rem' }}>归档</button> : null}
        </div>
      </div>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-bold mb-1" style={{ color: 'var(--text-muted)' }}>{label}</span>
      {children}
    </label>
  );
}

function ChipRow({ values }: { values: string[] }) {
  if (!values.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {values.slice(0, 8).map((value) => (
        <span key={value} className="badge" style={{ fontSize: '0.62rem' }}>{value}</span>
      ))}
    </div>
  );
}

function PanelSlice({ title, text }: { title: string; text: string }) {
  return (
    <div style={{ border: '1px solid var(--border-dim)', borderRadius: '0.45rem', padding: '0.65rem', background: 'rgba(120,113,108,0.06)' }}>
      <div className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>{title}</div>
      <p className="text-xs mt-1" style={{ color: 'var(--text-main)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{text}</p>
    </div>
  );
}

function RubricStatusBlock({ reviewState }: { reviewState: ReturnType<typeof extractDeconstructionReviewState> }) {
  const statusText = reviewState.rejected ? 'rejected' : reviewState.valid === true ? 'valid' : 'pending';
  return (
    <div style={{ border: `1px solid ${reviewState.rejected ? 'rgba(248,113,113,0.5)' : 'var(--border-dim)'}`, borderRadius: '0.45rem', padding: '0.65rem', background: reviewState.rejected ? 'rgba(127,29,29,0.12)' : 'rgba(120,113,108,0.06)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>LLM 校验</div>
        <span className="badge" style={{ fontSize: '0.62rem', color: reviewState.rejected ? '#fecaca' : undefined }}>{statusText}</span>
      </div>
      {reviewState.issues.length || reviewState.risks.length || reviewState.rejectedCandidates.length ? (
        <div className="mt-2 grid" style={{ gap: '0.5rem' }}>
          {reviewState.issues.map((issue, index) => (
            <div key={`${issue.code ?? 'issue'}-${index}`} className="text-xs" style={{ color: issue.severity === 'error' ? '#fecaca' : 'var(--text-main)', lineHeight: 1.55 }}>
              <strong>{issue.severity}</strong>{issue.code ? ` · ${issue.code}` : ''}{issue.targetRef ? ` · ${issue.targetRef}` : ''}: {issue.message}
            </div>
          ))}
          {reviewState.risks.map((risk) => (
            <div key={risk} className="text-xs" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>note: {risk}</div>
          ))}
          {reviewState.rejectedCandidates.length ? (
            <div className="grid" style={{ gap: '0.35rem' }}>
              <div className="text-xs font-bold" style={{ color: '#fecaca' }}>rejected candidates 不可写入</div>
              {reviewState.rejectedCandidates.map((candidate, index) => (
                <div key={`${candidate.id ?? 'candidate'}-${index}`} className="text-xs" style={{ color: 'var(--text-main)', lineHeight: 1.55 }}>
                  {candidate.title ?? candidate.id ?? '未命名候选'}{candidate.reason ? ` · ${candidate.reason}` : ''}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="text-xs mt-2" style={{ color: 'var(--text-dim)', lineHeight: 1.55 }}>暂无结构化校验备注；保存素材前仍需通过 Agent 校验。</div>
      )}
    </div>
  );
}

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  return (
    <details style={{ border: '1px solid var(--border-dim)', borderRadius: '0.45rem', padding: '0.65rem', background: 'rgba(120,113,108,0.06)' }}>
      <summary className="text-xs font-bold" style={{ color: 'var(--text-muted)', cursor: 'pointer' }}>{title}</summary>
      <pre className="mt-2 text-xs" style={{ color: 'var(--text-main)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.55 }}>{formatJson(value)}</pre>
    </details>
  );
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean) : [];
}

function formatRisk(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return formatJson(value);
  return String(value ?? '');
}

function uploadStatusLabel(status: DeconstructionFileUploadState['status']) {
  if (status === 'uploading') return '上传中';
  if (status === 'failed') return '失败';
  return '已上传';
}

function filterRows<T>(rows: T[], query: string, picker: (row: T) => Array<string | null | undefined>) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return rows;
  return rows.filter((row) => picker(row).some((value) => value?.toLowerCase().includes(normalized)));
}
