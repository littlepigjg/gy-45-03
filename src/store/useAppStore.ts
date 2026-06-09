import { create } from 'zustand';
import type { IconMeta, IconItem, Project, SpriteConfig, HistoryAction } from '../types';
import { generateId, iconItemToMeta } from '../utils';
import {
  saveIconDataUrl,
  getIconDataUrl,
  deleteIconBlob,
  deleteIconBulk,
} from '../utils/db';
import { HistoryManager } from '../utils/historyManager';

const STORAGE_KEY = 'css-sprite-tool-data';

type ToastFn = (msg: string) => void;
interface ToastHandlers {
  showSuccess: ToastFn;
  showError: ToastFn;
  showWarning: ToastFn;
  showInfo: ToastFn;
}

let toastHandlers: ToastHandlers = {
  showSuccess: () => {},
  showError: (m) => console.error(m),
  showWarning: (m) => console.warn(m),
  showInfo: (m) => console.info(m),
};

export function setStoreToastHandlers(handlers: ToastHandlers) {
  toastHandlers = handlers;
}

interface PersistedData {
  projects: Project[];
  icons: IconMeta[];
}

interface AppState {
  projects: Project[];
  icons: IconMeta[];
  activeProjectId: string | null;
  generatorIcons: IconItem[];
  spriteConfig: SpriteConfig;
  historyManager: HistoryManager | null;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;

  setToastHandlers: (handlers: ToastHandlers) => void;
  initHistoryManager: () => void;

  addIcons: (icons: IconItem[], projectId: string) => Promise<void>;
  removeIcon: (id: string) => Promise<void>;
  clearGeneratorIcons: () => void;
  setGeneratorIcons: (icons: IconItem[]) => void;
  updateSpriteConfig: (config: Partial<SpriteConfig>) => void;

  createProject: (name: string, description?: string) => Project;
  deleteProject: (id: string) => Promise<void>;
  renameProject: (id: string, name: string) => void;
  setActiveProject: (id: string | null) => void;
  addIconsToProject: (projectId: string, iconIds: string[]) => void;
  removeIconFromProject: (projectId: string, iconId: string) => void;
  reorderIcons: (projectId: string, newOrder: string[]) => void;
  moveIconsBetweenProjects: (sourceProjectId: string, targetProjectId: string, iconIds: string[]) => void;
  renameIcon: (iconId: string, newName: string) => void;

  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  clearHistory: () => void;
  getHistoryStats: () => { pastCount: number; futureCount: number; limit: number };
  getHistoryPast: () => HistoryAction[];
  getHistoryFuture: () => HistoryAction[];

  getIconsInProject: (projectId: string) => Promise<{
    items: IconItem[];
    total: number;
    loaded: number;
    failed: number;
  }>;
  getIconItem: (meta: IconMeta) => Promise<IconItem | null>;
}

function loadFromStorage(): PersistedData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        projects: parsed.projects || [],
        icons: parsed.icons || [],
      };
    }
  } catch {
    toastHandlers.showError('读取本地数据失败');
  }
  return { projects: [], icons: [] };
}

function saveToStorage(projects: Project[], icons: IconMeta[]): boolean {
  try {
    const payload = JSON.stringify({ projects, icons });
    localStorage.setItem(STORAGE_KEY, payload);
    return true;
  } catch {
    toastHandlers.showError('本地存储失败，浏览器存储空间可能已满');
    return false;
  }
}

const initialData = loadFromStorage();

export const useAppStore = create<AppState>((set, get) => {
  let historyManager: HistoryManager | null = null;

  const updateHistoryDerivedState = () => {
    if (!historyManager) return;
    set({
      canUndo: historyManager.canUndo(),
      canRedo: historyManager.canRedo(),
      undoLabel: historyManager.getUndoLabel(),
      redoLabel: historyManager.getRedoLabel(),
    });
  };

  return {
    projects: initialData.projects,
    icons: initialData.icons,
    activeProjectId: initialData.projects[0]?.id || null,
    generatorIcons: [],
    spriteConfig: {
      columns: 5,
      spacing: 4,
      bgColor: 'transparent',
      classPrefix: 'sprite',
      retina: false,
    },
    historyManager: null,
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,

    setToastHandlers: (handlers) => {
      setStoreToastHandlers(handlers);
    },

    initHistoryManager: () => {
      if (historyManager) return;
      historyManager = new HistoryManager({
        getProjects: () => get().projects,
        getIconsMeta: () => get().icons,
        setProjects: (projects) => set({ projects }),
        setIconsMeta: (icons) => set({ icons }),
        setActiveProjectId: (id) => set({ activeProjectId: id }),
        getActiveProjectId: () => get().activeProjectId,
        showToast: {
          success: (m) => toastHandlers.showSuccess(m),
          error: (m) => toastHandlers.showError(m),
          info: (m) => toastHandlers.showInfo(m),
        },
        persistAll: () => {
          const s = get();
          saveToStorage(s.projects, s.icons);
        },
      });
      historyManager.subscribe(updateHistoryDerivedState);
      set({ historyManager });
      updateHistoryDerivedState();
    },

    addIcons: async (items, projectId) => {
      if (items.length === 0) return;
      const metas: IconMeta[] = items.map(iconItemToMeta);

      try {
        for (const item of items) {
          await saveIconDataUrl(item.id, item.dataUrl);
        }
      } catch (e) {
        toastHandlers.showError('保存图片到本地数据库失败');
        throw e;
      }

      set((state) => {
        const existingIds = new Set(state.icons.map((i) => i.id));
        const newMetas = [...state.icons, ...metas.filter((m) => !existingIds.has(m.id))];
        const newProjects = state.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                iconIds: [...new Set([...p.iconIds, ...items.map((i) => i.id)])],
                updatedAt: Date.now(),
              }
            : p
        );
        saveToStorage(newProjects, newMetas);
        return { icons: newMetas, projects: newProjects };
      });

      if (historyManager) {
        await historyManager.record(
          'ADD_ICONS',
          { icons: items, projectId },
          `添加 ${items.length} 个图标`
        );
      }

      toastHandlers.showSuccess(`已保存 ${items.length} 个图标`);
    },

    removeIcon: async (id) => {
      const state = get();
      const meta = state.icons.find((i) => i.id === id);
      const projectIds = state.projects.filter((p) => p.iconIds.includes(id)).map((p) => p.id);

      let iconItem: IconItem | null = null;
      if (meta) {
        const dataUrl = await getIconDataUrl(id);
        if (dataUrl) {
          iconItem = { ...meta, dataUrl };
        }
      }

      try {
        await deleteIconBlob(id);
      } catch {
        toastHandlers.showError('删除图片数据失败');
      }

      set((state) => {
        const newIcons = state.icons.filter((i) => i.id !== id);
        const newProjects = state.projects.map((p) => ({
          ...p,
          iconIds: p.iconIds.filter((iid) => iid !== id),
          updatedAt: Date.now(),
        }));
        saveToStorage(newProjects, newIcons);
        return { icons: newIcons, projects: newProjects };
      });

      if (historyManager && iconItem) {
        await historyManager.record(
          'REMOVE_ICON',
          { icon: iconItem, projectIds },
          `删除图标 "${iconItem.name}"`
        );
      }
    },

    clearGeneratorIcons: () => set({ generatorIcons: [] }),

    setGeneratorIcons: (icons) => set({ generatorIcons: icons }),

    updateSpriteConfig: (config) =>
      set((state) => ({
        spriteConfig: { ...state.spriteConfig, ...config },
      })),

    createProject: (name, description = '') => {
      const project: Project = {
        id: generateId(),
        name,
        description,
        iconIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      set((state) => {
        const newProjects = [...state.projects, project];
        saveToStorage(newProjects, state.icons);
        return { projects: newProjects, activeProjectId: project.id };
      });

      if (historyManager) {
        historyManager.record(
          'CREATE_PROJECT',
          { project },
          `创建项目 "${name}"`
        );
      }

      toastHandlers.showSuccess(`项目 "${name}" 已创建`);
      return project;
    },

    deleteProject: async (id) => {
      const state = get();
      const project = state.projects.find((p) => p.id === id);
      if (!project) return;

      const projectIconIds = new Set(project.iconIds);
      const newProjects = state.projects.filter((p) => p.id !== id);
      const remainingProjectIconIds = new Set(
        newProjects.flatMap((p) => p.iconIds)
      );
      const orphanedIds = [...projectIconIds].filter(
        (iid) => !remainingProjectIconIds.has(iid)
      );

      const deletedIcons: IconItem[] = [];
      for (const oid of orphanedIds) {
        const meta = state.icons.find((i) => i.id === oid);
        if (meta) {
          const dataUrl = await getIconDataUrl(oid);
          if (dataUrl) {
            deletedIcons.push({ ...meta, dataUrl });
          }
        }
      }

      if (orphanedIds.length > 0) {
        try {
          await deleteIconBulk(orphanedIds);
        } catch {
          toastHandlers.showError('清理图片数据失败');
        }
      }

      set((s) => {
        const newIcons = s.icons.filter((i) => !orphanedIds.includes(i.id));
        saveToStorage(newProjects, newIcons);
        return {
          projects: newProjects,
          icons: newIcons,
          activeProjectId:
            s.activeProjectId === id ? newProjects[0]?.id || null : s.activeProjectId,
        };
      });

      if (historyManager) {
        await historyManager.record(
          'DELETE_PROJECT',
          { project, icons: deletedIcons },
          `删除项目 "${project.name}"`
        );
      }

      toastHandlers.showInfo('项目已删除');
    },

    renameProject: (id, name) => {
      const state = get();
      const project = state.projects.find((p) => p.id === id);
      const oldName = project?.name || '';

      set((state) => {
        const newProjects = state.projects.map((p) =>
          p.id === id ? { ...p, name, updatedAt: Date.now() } : p
        );
        saveToStorage(newProjects, state.icons);
        return { projects: newProjects };
      });

      if (historyManager && oldName !== name) {
        historyManager.record(
          'RENAME_PROJECT',
          { projectId: id, oldName, newName: name },
          `重命名项目 "${oldName}" 为 "${name}"`
        );
      }
    },

    setActiveProject: (id) => set({ activeProjectId: id }),

    addIconsToProject: (projectId, iconIds) => {
      set((state) => {
        const newProjects = state.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                iconIds: [...new Set([...p.iconIds, ...iconIds])],
                updatedAt: Date.now(),
              }
            : p
        );
        saveToStorage(newProjects, state.icons);
        return { projects: newProjects };
      });

      if (historyManager) {
        historyManager.record(
          'ADD_ICONS_TO_PROJECT',
          { projectId, iconIds },
          `添加 ${iconIds.length} 个图标到项目`
        );
      }
    },

    removeIconFromProject: (projectId, iconId) => {
      set((state) => {
        const newProjects = state.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                iconIds: p.iconIds.filter((id) => id !== iconId),
                updatedAt: Date.now(),
              }
            : p
        );
        saveToStorage(newProjects, state.icons);
        return { projects: newProjects };
      });

      if (historyManager) {
        const meta = get().icons.find((i) => i.id === iconId);
        historyManager.record(
          'REMOVE_ICON_FROM_PROJECT',
          { projectId, iconId },
          `从项目移除图标 "${meta?.name || iconId}"`
        );
      }
    },

    reorderIcons: (projectId, newOrder) => {
      const state = get();
      const project = state.projects.find((p) => p.id === projectId);
      const oldOrder = project?.iconIds || [];

      set((state) => {
        const newProjects = state.projects.map((p) =>
          p.id === projectId ? { ...p, iconIds: newOrder, updatedAt: Date.now() } : p
        );
        saveToStorage(newProjects, state.icons);
        return { projects: newProjects };
      });

      if (historyManager) {
        historyManager.record(
          'REORDER_ICONS',
          { projectId, oldOrder, newOrder },
          '重新排序图标'
        );
      }
    },

    moveIconsBetweenProjects: (sourceProjectId, targetProjectId, iconIds) => {
      const idSet = new Set(iconIds);
      set((state) => {
        const newProjects = state.projects.map((p) => {
          if (p.id === sourceProjectId) {
            return { ...p, iconIds: p.iconIds.filter((id) => !idSet.has(id)), updatedAt: Date.now() };
          }
          if (p.id === targetProjectId) {
            return { ...p, iconIds: [...new Set([...p.iconIds, ...iconIds])], updatedAt: Date.now() };
          }
          return p;
        });
        saveToStorage(newProjects, state.icons);
        return { projects: newProjects };
      });

      if (historyManager) {
        historyManager.record(
          'MOVE_ICONS_BETWEEN_PROJECTS',
          { sourceProjectId, targetProjectId, iconIds },
          `移动 ${iconIds.length} 个图标`
        );
      }
    },

    renameIcon: (iconId, newName) => {
      const state = get();
      const icon = state.icons.find((i) => i.id === iconId);
      const oldName = icon?.name || '';

      set((state) => {
        const newIcons = state.icons.map((i) =>
          i.id === iconId ? { ...i, name: newName } : i
        );
        saveToStorage(state.projects, newIcons);
        return { icons: newIcons };
      });

      if (historyManager && oldName !== newName) {
        historyManager.record(
          'RENAME_ICON',
          { iconId, oldName, newName },
          `重命名图标 "${oldName}" 为 "${newName}"`
        );
      }
    },

    undo: async () => {
      if (!historyManager) return false;
      return historyManager.undo();
    },

    redo: async () => {
      if (!historyManager) return false;
      return historyManager.redo();
    },

    clearHistory: () => {
      if (historyManager) {
        historyManager.clear();
      }
    },

    getHistoryStats: () => {
      if (!historyManager) return { pastCount: 0, futureCount: 0, limit: 50 };
      return historyManager.getStats();
    },

    getHistoryPast: () => {
      if (!historyManager) return [];
      return historyManager.getPast();
    },

    getHistoryFuture: () => {
      if (!historyManager) return [];
      return historyManager.getFuture();
    },

    getIconItem: async (meta) => {
      try {
        const dataUrl = await getIconDataUrl(meta.id);
        if (!dataUrl) {
          toastHandlers.showWarning(`图标 "${meta.name}" 数据缺失`);
          return null;
        }
        return { ...meta, dataUrl };
      } catch {
        toastHandlers.showError(`加载图标 "${meta.name}" 失败`);
        return null;
      }
    },

    getIconsInProject: async (projectId) => {
      const state = get();
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) return { items: [], total: 0, loaded: 0, failed: 0 };
      const metaMap = new Map(state.icons.map((i) => [i.id, i]));
      const metas = project.iconIds
        .map((id) => metaMap.get(id))
        .filter((m): m is IconMeta => !!m);

      const items: IconItem[] = [];
      let failed = 0;
      for (const meta of metas) {
        const item = await get().getIconItem(meta);
        if (item) items.push(item);
        else failed++;
      }
      if (failed > 0) {
        toastHandlers.showWarning(`成功加载 ${items.length} 个图标，${failed} 个加载失败`);
      }
      return { items, total: metas.length, loaded: items.length, failed };
    },
  };
});

export { generateId };
