import { useCallback, useState } from 'react';
import { apiFetch } from './useContinuityActions';
import type { ComparableWork, DeconstructionNote, MarketSnapshot, StoryMaterial } from '../types/dashboard';
import type {
  ComparableWorkFormData,
  DeconstructionNoteFormData,
  MarketSnapshotFormData,
  StoryMaterialFormData,
} from '../lib/marketStoryMaterialPanelModel';

function useResource<TItem, TForm>(projectId: string, resourcePath: string, loadErrorText: string, saveErrorText: string, archiveErrorText: string) {
  const [items, setItems] = useState<TItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [formLoading, setFormLoading] = useState(false);
  const [error, setError] = useState('');

  const collectionPath = useCallback(() => `/projects/${projectId}/${resourcePath}`, [projectId, resourcePath]);
  const itemPath = useCallback((id: string) => `${collectionPath()}/${id}`, [collectionPath]);

  const load = useCallback(async () => {
    if (!projectId) {
      setItems([]);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const rows = await apiFetch<TItem[]>(collectionPath());
      setItems(rows ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : loadErrorText);
    } finally {
      setLoading(false);
    }
  }, [collectionPath, loadErrorText, projectId]);

  const create = useCallback(async (payload: TForm) => {
    if (!projectId) return false;

    setFormLoading(true);
    setError('');
    try {
      await apiFetch<TItem>(collectionPath(), { method: 'POST', body: JSON.stringify(payload) });
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : saveErrorText);
      return false;
    } finally {
      setFormLoading(false);
    }
  }, [collectionPath, projectId, saveErrorText]);

  const archive = useCallback(async (id: string) => {
    if (!projectId) return false;

    setFormLoading(true);
    setError('');
    try {
      await apiFetch(itemPath(id), { method: 'DELETE' });
      return true;
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : archiveErrorText);
      return false;
    } finally {
      setFormLoading(false);
    }
  }, [archiveErrorText, itemPath, projectId]);

  const update = useCallback(async (id: string, payload: Partial<TForm>) => {
    if (!projectId) return false;

    setFormLoading(true);
    setError('');
    try {
      await apiFetch<TItem>(itemPath(id), { method: 'PATCH', body: JSON.stringify(payload) });
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : saveErrorText);
      return false;
    } finally {
      setFormLoading(false);
    }
  }, [itemPath, projectId, saveErrorText]);

  return { items, loading, formLoading, error, setError, load, create, update, archive };
}

export function useMarketStoryMaterialActions(projectId: string) {
  const marketSnapshots = useResource<MarketSnapshot, MarketSnapshotFormData>(
    projectId,
    'market-snapshots',
    '加载市场观察失败',
    '保存市场观察失败',
    '归档市场观察失败',
  );
  const comparableWorks = useResource<ComparableWork, ComparableWorkFormData>(
    projectId,
    'comparable-works',
    '加载竞品元信息失败',
    '保存竞品元信息失败',
    '归档竞品元信息失败',
  );
  const deconstructionNotes = useResource<DeconstructionNote, DeconstructionNoteFormData>(
    projectId,
    'deconstruction-notes',
    '加载拆文笔记失败',
    '保存拆文笔记失败',
    '归档拆文笔记失败',
  );
  const storyMaterials = useResource<StoryMaterial, StoryMaterialFormData>(
    projectId,
    'story-materials',
    '加载故事素材失败',
    '保存故事素材失败',
    '归档故事素材失败',
  );

  const loadAll = useCallback(async () => {
    await Promise.all([
      marketSnapshots.load(),
      comparableWorks.load(),
      deconstructionNotes.load(),
      storyMaterials.load(),
    ]);
  }, [comparableWorks, deconstructionNotes, marketSnapshots, storyMaterials]);

  return {
    marketSnapshots,
    comparableWorks,
    deconstructionNotes,
    storyMaterials,
    loadAll,
  };
}
