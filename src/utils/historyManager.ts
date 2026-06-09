import type {
  HistoryAction,
  HistoryActionType,
  HistoryActionPayload,
  HistoryState,
  HistoryActionPayloadAddIcons,
  HistoryActionPayloadRemoveIcon,
  HistoryActionPayloadRenameProject,
  HistoryActionPayloadReorderIcons,
  HistoryActionPayloadMoveIconsBetweenProjects,
  HistoryActionPayloadCreateProject,
  HistoryActionPayloadDeleteProject,
  HistoryActionPayloadAddIconsToProject,
  HistoryActionPayloadRemoveIconFromProject,
  HistoryActionPayloadRenameIcon,
  IconItem,
  Project,
  IconMeta,
} from '../types';
import { generateId } from './index';
import {
  saveIconDataUrl,
  getIconDataUrl,
  deleteIconBlob,
  deleteIconBulk,
} from './db';

const HISTORY_STORAGE_KEY = 'css-sprite-tool-history-meta';
const MAX_HISTORY_LIMIT = 50;

interface HistoryStoreContext {
  getProjects: () => Project[];
  getIconsMeta: () => IconMeta[];
  setProjects: (projects: Project[]) => void;
  setIconsMeta: (icons: IconMeta[]) => void;
  setActiveProjectId: (id: string | null) => void;
  getActiveProjectId: () => string | null;
  showToast: {
    success: (msg: string) => void;
    error: (msg: string) => void;
    info: (msg: string) => void;
  };
  persistAll: () => void;
}

type ActionHandler<T extends HistoryActionPayload> = {
  apply: (payload: T, ctx: HistoryStoreContext) => Promise<void> | void;
  revert: (payload: T, ctx: HistoryStoreContext) => Promise<void> | void;
  createInverse: (payload: T, ctx: HistoryStoreContext) => Promise<HistoryActionPayload> | HistoryActionPayload;
};

const actionHandlers: Record<HistoryActionType, ActionHandler<HistoryActionPayload>> = {
  ADD_ICONS: {
    apply: async (payload: HistoryActionPayloadAddIcons, ctx: HistoryStoreContext) => {
      const { icons, projectId } = payload;
      for (const icon of icons) {
        await saveIconDataUrl(icon.id, icon.dataUrl);
      }
      const metas = icons.map(({ dataUrl, ...meta }) => {
        void dataUrl;
        return meta;
      });
      const existingIconIds = new Set(ctx.getIconsMeta().map((i) => i.id));
      const newMetas = [...ctx.getIconsMeta(), ...metas.filter((m) => !existingIconIds.has(m.id))];
      ctx.setIconsMeta(newMetas);
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId
          ? {
              ...p,
              iconIds: [...new Set([...p.iconIds, ...icons.map((i) => i.id)])],
              updatedAt: Date.now(),
            }
          : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    revert: async (payload: HistoryActionPayloadAddIcons, ctx: HistoryStoreContext) => {
      const { icons, projectId } = payload;
      const iconIds = new Set(icons.map((i) => i.id));
      const remainingProjects = ctx.getProjects().filter((p) => p.id !== projectId);
      const remainingIconIds = new Set(remainingProjects.flatMap((p) => p.iconIds));
      const orphanedIds = icons.map((i) => i.id).filter((id) => !remainingIconIds.has(id));
      if (orphanedIds.length > 0) {
        await deleteIconBulk(orphanedIds);
      }
      ctx.setIconsMeta(ctx.getIconsMeta().filter((i) => !orphanedIds.includes(i.id)));
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId
          ? { ...p, iconIds: p.iconIds.filter((id) => !iconIds.has(id)), updatedAt: Date.now() }
          : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadAddIcons) => ({
      type: 'REMOVE_ICONS' as unknown as HistoryActionType,
      icons: payload.icons.map(({ dataUrl, ...meta }) => {
        void dataUrl;
        return meta;
      }),
      projectId: payload.projectId,
    }) as unknown as HistoryActionPayload,
  },

  REMOVE_ICON: {
    apply: async (payload: HistoryActionPayloadRemoveIcon, ctx: HistoryStoreContext) => {
      const { icon } = payload;
      await deleteIconBlob(icon.id);
      ctx.setIconsMeta(ctx.getIconsMeta().filter((i) => i.id !== icon.id));
      const newProjects = ctx.getProjects().map((p) => ({
        ...p,
        iconIds: p.iconIds.filter((id) => id !== icon.id),
        updatedAt: Date.now(),
      }));
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    revert: async (payload: HistoryActionPayloadRemoveIcon, ctx: HistoryStoreContext) => {
      const { icon, projectIds } = payload;
      await saveIconDataUrl(icon.id, icon.dataUrl);
      const metas = ctx.getIconsMeta();
      if (!metas.find((m) => m.id === icon.id)) {
        const { dataUrl, ...meta } = icon;
        void dataUrl;
        ctx.setIconsMeta([...metas, meta]);
      }
      const newProjects = ctx.getProjects().map((p) =>
        projectIds.includes(p.id)
          ? { ...p, iconIds: [...new Set([...p.iconIds, icon.id])], updatedAt: Date.now() }
          : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadRemoveIcon) => payload,
  },

  RENAME_PROJECT: {
    apply: (payload: HistoryActionPayloadRenameProject, ctx: HistoryStoreContext) => {
      const { projectId, newName } = payload;
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId ? { ...p, name: newName, updatedAt: Date.now() } : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    revert: (payload: HistoryActionPayloadRenameProject, ctx: HistoryStoreContext) => {
      const { projectId, oldName } = payload;
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId ? { ...p, name: oldName, updatedAt: Date.now() } : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadRenameProject) => ({
      ...payload,
      oldName: payload.newName,
      newName: payload.oldName,
    }),
  },

  REORDER_ICONS: {
    apply: (payload: HistoryActionPayloadReorderIcons, ctx: HistoryStoreContext) => {
      const { projectId, newOrder } = payload;
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId ? { ...p, iconIds: newOrder, updatedAt: Date.now() } : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    revert: (payload: HistoryActionPayloadReorderIcons, ctx: HistoryStoreContext) => {
      const { projectId, oldOrder } = payload;
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId ? { ...p, iconIds: oldOrder, updatedAt: Date.now() } : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadReorderIcons) => ({
      ...payload,
      oldOrder: payload.newOrder,
      newOrder: payload.oldOrder,
    }),
  },

  MOVE_ICONS_BETWEEN_PROJECTS: {
    apply: (payload: HistoryActionPayloadMoveIconsBetweenProjects, ctx: HistoryStoreContext) => {
      const { sourceProjectId, targetProjectId, iconIds } = payload;
      const idSet = new Set(iconIds);
      const newProjects = ctx.getProjects().map((p) => {
        if (p.id === sourceProjectId) {
          return { ...p, iconIds: p.iconIds.filter((id) => !idSet.has(id)), updatedAt: Date.now() };
        }
        if (p.id === targetProjectId) {
          return { ...p, iconIds: [...new Set([...p.iconIds, ...iconIds])], updatedAt: Date.now() };
        }
        return p;
      });
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    revert: (payload: HistoryActionPayloadMoveIconsBetweenProjects, ctx: HistoryStoreContext) => {
      const { sourceProjectId, targetProjectId, iconIds } = payload;
      const idSet = new Set(iconIds);
      const newProjects = ctx.getProjects().map((p) => {
        if (p.id === targetProjectId) {
          return { ...p, iconIds: p.iconIds.filter((id) => !idSet.has(id)), updatedAt: Date.now() };
        }
        if (p.id === sourceProjectId) {
          return { ...p, iconIds: [...new Set([...p.iconIds, ...iconIds])], updatedAt: Date.now() };
        }
        return p;
      });
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadMoveIconsBetweenProjects) => ({
      ...payload,
      sourceProjectId: payload.targetProjectId,
      targetProjectId: payload.sourceProjectId,
    }),
  },

  CREATE_PROJECT: {
    apply: (payload: HistoryActionPayloadCreateProject, ctx: HistoryStoreContext) => {
      const { project } = payload;
      const projects = ctx.getProjects();
      if (projects.find((p) => p.id === project.id)) return;
      ctx.setProjects([...projects, project]);
      ctx.setActiveProjectId(project.id);
      ctx.persistAll();
    },
    revert: async (payload: HistoryActionPayloadCreateProject, ctx: HistoryStoreContext) => {
      const { project } = payload;
      const projectIconIds = new Set(project.iconIds);
      const newProjects = ctx.getProjects().filter((p) => p.id !== project.id);
      const remainingIconIds = new Set(newProjects.flatMap((p) => p.iconIds));
      const orphanedIds = [...projectIconIds].filter((id) => !remainingIconIds.has(id));
      if (orphanedIds.length > 0) {
        await deleteIconBulk(orphanedIds);
      }
      ctx.setIconsMeta(ctx.getIconsMeta().filter((i) => !orphanedIds.includes(i.id)));
      ctx.setProjects(newProjects);
      const activeId = ctx.getActiveProjectId();
      if (activeId === project.id) {
        ctx.setActiveProjectId(newProjects[0]?.id || null);
      }
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadCreateProject) => payload,
  },

  DELETE_PROJECT: {
    apply: async (payload: HistoryActionPayloadDeleteProject, ctx: HistoryStoreContext) => {
      const { project, icons } = payload;
      for (const icon of icons) {
        await saveIconDataUrl(icon.id, icon.dataUrl);
      }
      const metas = icons.map(({ dataUrl, ...meta }) => {
        void dataUrl;
        return meta;
      });
      const existingIds = new Set(ctx.getIconsMeta().map((i) => i.id));
      const newMetas = [...ctx.getIconsMeta(), ...metas.filter((m) => !existingIds.has(m.id))];
      ctx.setIconsMeta(newMetas);
      const projects = ctx.getProjects();
      if (!projects.find((p) => p.id === project.id)) {
        ctx.setProjects([...projects, project]);
      }
      if (ctx.getActiveProjectId() == null) {
        ctx.setActiveProjectId(project.id);
      }
      ctx.persistAll();
    },
    revert: async (payload: HistoryActionPayloadDeleteProject, ctx: HistoryStoreContext) => {
      const { project } = payload;
      const projectIconIds = new Set(project.iconIds);
      const newProjects = ctx.getProjects().filter((p) => p.id !== project.id);
      const remainingIconIds = new Set(newProjects.flatMap((p) => p.iconIds));
      const orphanedIds = [...projectIconIds].filter((id) => !remainingIconIds.has(id));
      if (orphanedIds.length > 0) {
        await deleteIconBulk(orphanedIds);
      }
      ctx.setIconsMeta(ctx.getIconsMeta().filter((i) => !orphanedIds.includes(i.id)));
      ctx.setProjects(newProjects);
      const activeId = ctx.getActiveProjectId();
      if (activeId === project.id) {
        ctx.setActiveProjectId(newProjects[0]?.id || null);
      }
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadDeleteProject) => payload,
  },

  ADD_ICONS_TO_PROJECT: {
    apply: (payload: HistoryActionPayloadAddIconsToProject, ctx: HistoryStoreContext) => {
      const { projectId, iconIds } = payload;
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId
          ? { ...p, iconIds: [...new Set([...p.iconIds, ...iconIds])], updatedAt: Date.now() }
          : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    revert: (payload: HistoryActionPayloadAddIconsToProject, ctx: HistoryStoreContext) => {
      const { projectId, iconIds } = payload;
      const idSet = new Set(iconIds);
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId
          ? { ...p, iconIds: p.iconIds.filter((id) => !idSet.has(id)), updatedAt: Date.now() }
          : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadAddIconsToProject) => ({
      ...payload,
    }),
  },

  REMOVE_ICON_FROM_PROJECT: {
    apply: (payload: HistoryActionPayloadRemoveIconFromProject, ctx: HistoryStoreContext) => {
      const { projectId, iconId } = payload;
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId
          ? { ...p, iconIds: p.iconIds.filter((id) => id !== iconId), updatedAt: Date.now() }
          : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    revert: (payload: HistoryActionPayloadRemoveIconFromProject, ctx: HistoryStoreContext) => {
      const { projectId, iconId } = payload;
      const newProjects = ctx.getProjects().map((p) =>
        p.id === projectId
          ? { ...p, iconIds: [...new Set([...p.iconIds, iconId])], updatedAt: Date.now() }
          : p
      );
      ctx.setProjects(newProjects);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadRemoveIconFromProject) => payload,
  },

  RENAME_ICON: {
    apply: (payload: HistoryActionPayloadRenameIcon, ctx: HistoryStoreContext) => {
      const { iconId, newName } = payload;
      const newIcons = ctx.getIconsMeta().map((i) =>
        i.id === iconId ? { ...i, name: newName } : i
      );
      ctx.setIconsMeta(newIcons);
      ctx.persistAll();
    },
    revert: (payload: HistoryActionPayloadRenameIcon, ctx: HistoryStoreContext) => {
      const { iconId, oldName } = payload;
      const newIcons = ctx.getIconsMeta().map((i) =>
        i.id === iconId ? { ...i, name: oldName } : i
      );
      ctx.setIconsMeta(newIcons);
      ctx.persistAll();
    },
    createInverse: (payload: HistoryActionPayloadRenameIcon) => ({
      ...payload,
      oldName: payload.newName,
      newName: payload.oldName,
    }),
  },
};

export class HistoryManager {
  private past: HistoryAction[] = [];
  private future: HistoryAction[] = [];
  private ctx: HistoryStoreContext;
  private listeners: Set<() => void> = new Set();

  constructor(ctx: HistoryStoreContext) {
    this.ctx = ctx;
    this.loadFromStorage();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    this.listeners.forEach((l) => l());
  }

  private serializeForStorage(): HistoryState {
    const serializeAction = (action: HistoryAction): HistoryAction => {
      if (action.type === 'ADD_ICONS') {
        const p = action.payload as HistoryActionPayloadAddIcons;
        const iconsWithoutData = p.icons.map(({ dataUrl, ...rest }) => {
          void dataUrl;
          return rest;
        });
        return { ...action, payload: { ...p, icons: iconsWithoutData } } as unknown as HistoryAction;
      }
      if (action.type === 'REMOVE_ICON') {
        const p = action.payload as HistoryActionPayloadRemoveIcon;
        const { dataUrl, ...iconWithoutData } = p.icon;
        void dataUrl;
        return { ...action, payload: { ...p, icon: iconWithoutData } } as unknown as HistoryAction;
      }
      if (action.type === 'DELETE_PROJECT') {
        const p = action.payload as HistoryActionPayloadDeleteProject;
        const iconsWithoutData = p.icons.map(({ dataUrl, ...rest }) => {
          void dataUrl;
          return rest;
        });
        return { ...action, payload: { ...p, icons: iconsWithoutData } } as unknown as HistoryAction;
      }
      return action;
    };

    return {
      past: this.past.map(serializeAction),
      future: this.future.map(serializeAction),
    };
  }

  private saveToStorage() {
    try {
      const data = this.serializeForStorage();
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('保存历史记录失败:', e);
    }
  }

  private async hydrateAction(action: unknown): Promise<HistoryAction> {
    const rawAction = action as Record<string, unknown>;
    if (rawAction.type === 'ADD_ICONS') {
      const p = rawAction.payload as unknown as HistoryActionPayloadAddIcons;
      const icons: IconItem[] = [];
      for (const meta of p.icons) {
        const dataUrl = await getIconDataUrl(meta.id);
        if (dataUrl) {
          icons.push({ ...meta, dataUrl });
        }
      }
      return { ...(rawAction as unknown as HistoryAction), payload: { ...p, icons } };
    }
    if (rawAction.type === 'REMOVE_ICON') {
      const p = rawAction.payload as unknown as HistoryActionPayloadRemoveIcon;
      const dataUrl = await getIconDataUrl(p.icon.id);
      return {
        ...(rawAction as unknown as HistoryAction),
        payload: { ...p, icon: { ...p.icon, dataUrl: dataUrl || '' } },
      };
    }
    if (rawAction.type === 'DELETE_PROJECT') {
      const p = rawAction.payload as unknown as HistoryActionPayloadDeleteProject;
      const icons: IconItem[] = [];
      for (const meta of p.icons) {
        const dataUrl = await getIconDataUrl(meta.id);
        if (dataUrl) {
          icons.push({ ...meta, dataUrl });
        }
      }
      return { ...(rawAction as unknown as HistoryAction), payload: { ...p, icons } };
    }
    return action as HistoryAction;
  }

  private async loadFromStorage() {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const past: HistoryAction[] = [];
        const future: HistoryAction[] = [];
        for (const a of parsed.past || []) {
          past.push(await this.hydrateAction(a));
        }
        for (const a of parsed.future || []) {
          future.push(await this.hydrateAction(a));
        }
        this.past = past;
        this.future = future;
      }
    } catch (e) {
      console.warn('加载历史记录失败:', e);
    }
    this.notify();
  }

  getPast(): HistoryAction[] {
    return [...this.past];
  }

  getFuture(): HistoryAction[] {
    return [...this.future];
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  getUndoLabel(): string | null {
    if (!this.canUndo()) return null;
    return this.past[this.past.length - 1].label;
  }

  getRedoLabel(): string | null {
    if (!this.canRedo()) return null;
    return this.future[this.future.length - 1].label;
  }

  private trimHistory() {
    if (this.past.length > MAX_HISTORY_LIMIT) {
      this.past = this.past.slice(-MAX_HISTORY_LIMIT);
    }
  }

  async record<T extends HistoryActionPayload>(
    type: HistoryActionType,
    payload: T,
    label: string
  ): Promise<HistoryAction> {
    const action: HistoryAction = {
      id: generateId(),
      type,
      payload,
      timestamp: Date.now(),
      label,
    };
    this.past.push(action);
    this.future = [];
    this.trimHistory();
    this.saveToStorage();
    this.notify();
    return action;
  }

  async undo(): Promise<boolean> {
    if (!this.canUndo()) return false;
    const action = this.past.pop()!;
    try {
      const handler = actionHandlers[action.type];
      await handler.revert(action.payload, this.ctx);
      this.future.push(action);
      this.saveToStorage();
      this.notify();
      this.ctx.showToast.info(`已撤销: ${action.label}`);
      return true;
    } catch {
      this.past.push(action);
      this.ctx.showToast.error('撤销失败');
      return false;
    }
  }

  async redo(): Promise<boolean> {
    if (!this.canRedo()) return false;
    const action = this.future.pop()!;
    try {
      const handler = actionHandlers[action.type];
      await handler.apply(action.payload, this.ctx);
      this.past.push(action);
      this.saveToStorage();
      this.notify();
      this.ctx.showToast.info(`已重做: ${action.label}`);
      return true;
    } catch {
      this.future.push(action);
      this.ctx.showToast.error('重做失败');
      return false;
    }
  }

  clear() {
    this.past = [];
    this.future = [];
    this.saveToStorage();
    this.notify();
  }

  getStats() {
    return {
      pastCount: this.past.length,
      futureCount: this.future.length,
      limit: MAX_HISTORY_LIMIT,
    };
  }
}

export { MAX_HISTORY_LIMIT };
