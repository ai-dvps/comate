import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import i18next from 'i18next';

export interface FileEntry {
  path: string;
  type: 'file' | 'folder';
}

interface SearchResponse {
  query: string;
  results: FileEntry[];
  source: 'rg' | 'fallback';
  truncated: boolean;
}

interface FilesState {
  resultsByWorkspace: Record<string, FileEntry[] | undefined>;
  loadingByWorkspace: Record<string, boolean>;
  errorByWorkspace: Record<string, string | undefined>;
  truncatedByWorkspace: Record<string, boolean>;

  search: (workspaceId: string, query: string, limit?: number, key?: string) => void;
  clearFilesForWorkspace: (workspaceId: string) => void;
}

const DEBOUNCE_MS = 120;
const API_BASE = '/api';
const DEFAULT_LIMIT = 200;

interface PerWorkspaceState {
  debounceTimer?: ReturnType<typeof setTimeout>;
  abortController?: AbortController;
  // The query the most recent committed request was issued against — used to
  // drop responses that lost a race when an even-newer request hasn't aborted
  // them yet.
  latestQuery?: string;
}

const perWorkspace = new Map<string, PerWorkspaceState>();

function getWorkspaceState(workspaceId: string): PerWorkspaceState {
  let state = perWorkspace.get(workspaceId);
  if (!state) {
    state = {};
    perWorkspace.set(workspaceId, state);
  }
  return state;
}

async function runSearch(
  set: (
    updater: (state: FilesState) => FilesState | Partial<FilesState>,
  ) => void,
  workspaceId: string,
  query: string,
  limit: number = DEFAULT_LIMIT,
  key: string = workspaceId,
): Promise<void> {
  const ws = getWorkspaceState(key);
  ws.abortController?.abort();
  const controller = new AbortController();
  ws.abortController = controller;
  ws.latestQuery = query;

  try {
    const url = `${API_BASE}/workspaces/${workspaceId}/files/search?q=${encodeURIComponent(query)}&limit=${limit}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: i18next.t('common:requestFailed', 'Request failed') }));
      throw new Error(body.error || `HTTP ${res.status}`);
    }
    const data = (await res.json()) as SearchResponse;
    if (controller.signal.aborted || ws.latestQuery !== query) return;
    const results = Array.isArray(data.results) ? data.results : [];
    set((state) => ({
      resultsByWorkspace: { ...state.resultsByWorkspace, [key]: results },
      truncatedByWorkspace: { ...state.truncatedByWorkspace, [key]: Boolean(data.truncated) },
      loadingByWorkspace: { ...state.loadingByWorkspace, [key]: false },
    }));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    if (err instanceof Error && err.name === 'AbortError') return;
    if (controller.signal.aborted || ws.latestQuery !== query) return;
    const message =
      err instanceof Error ? err.message : i18next.t('common:failedToSearchFiles', 'Failed to search files');
    set((state) => ({
      errorByWorkspace: { ...state.errorByWorkspace, [key]: message },
      loadingByWorkspace: { ...state.loadingByWorkspace, [key]: false },
    }));
  }
}

export const useFilesStore = create<FilesState>((set) => ({
  resultsByWorkspace: {},
  loadingByWorkspace: {},
  errorByWorkspace: {},
  truncatedByWorkspace: {},

  search: (workspaceId: string, query: string, limit?: number, key = workspaceId) => {
    if (!workspaceId) return;

    const ws = getWorkspaceState(key);
    if (ws.debounceTimer) clearTimeout(ws.debounceTimer);
    ws.abortController?.abort();
    set(state => ({
      loadingByWorkspace: { ...state.loadingByWorkspace, [key]: true },
      resultsByWorkspace: { ...state.resultsByWorkspace, [key]: undefined },
      errorByWorkspace: { ...state.errorByWorkspace, [key]: undefined },
      truncatedByWorkspace: { ...state.truncatedByWorkspace, [key]: false },
    }));

    ws.debounceTimer = setTimeout(() => {
      ws.debounceTimer = undefined;
      void runSearch(set, workspaceId, query, limit, key);
    }, DEBOUNCE_MS);
  },

  clearFilesForWorkspace: (workspaceId: string) => {
    if (!workspaceId) return;
    const ws = perWorkspace.get(workspaceId);
    if (ws) {
      if (ws.debounceTimer) clearTimeout(ws.debounceTimer);
      ws.abortController?.abort();
      perWorkspace.delete(workspaceId);
    }
    set((state) => {
      const nextResults = { ...state.resultsByWorkspace };
      const nextLoading = { ...state.loadingByWorkspace };
      const nextError = { ...state.errorByWorkspace };
      const nextTruncated = { ...state.truncatedByWorkspace };
      delete nextResults[workspaceId];
      delete nextLoading[workspaceId];
      delete nextError[workspaceId];
      delete nextTruncated[workspaceId];
      return {
        resultsByWorkspace: nextResults,
        loadingByWorkspace: nextLoading,
        errorByWorkspace: nextError,
        truncatedByWorkspace: nextTruncated,
      };
    });
  },
}));

export interface UseFilesResult {
  results: FileEntry[];
  loading: boolean;
  error: string | undefined;
  truncated: boolean;
  search: (query: string, limit?: number) => void;
  clear: () => void;
}

// The explorer and @ completion can be active in the same workspace at once.
export function useFiles(workspaceId: string, scope?: 'tree'): UseFilesResult {
  const key = scope ? `tree:${workspaceId}` : workspaceId;
  const results = useFilesStore((s) => s.resultsByWorkspace[key]);
  const loading = useFilesStore((s) =>
    Boolean(s.loadingByWorkspace[key]),
  );
  const error = useFilesStore((s) => s.errorByWorkspace[key]);
  const truncated = useFilesStore((s) =>
    Boolean(s.truncatedByWorkspace[key]),
  );
  const searchFiles = useFilesStore((s) => s.search);
  const clearFiles = useFilesStore((s) => s.clearFilesForWorkspace);

  const search = useCallback(
    (query: string, limit?: number) => searchFiles(workspaceId, query, limit, key),
    [searchFiles, workspaceId, key],
  );
  const clear = useCallback(
    () => clearFiles(key),
    [clearFiles, key],
  );
  useEffect(() => scope ? clear : undefined, [clear, scope]);

  return {
    results: results ?? [],
    loading,
    error,
    truncated,
    search,
    clear,
  };
}
