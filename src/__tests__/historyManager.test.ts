import { describe, it, expect, beforeEach, vi } from 'vitest';
import { HistoryManager, MAX_HISTORY_LIMIT } from '@/utils/historyManager';
import type {
  Project,
  IconMeta,
  IconItem,
  HistoryActionPayloadRenameProject,
  HistoryActionPayloadReorderIcons,
  HistoryActionPayloadAddIconsToProject,
  HistoryActionPayloadRemoveIconFromProject,
  HistoryActionPayloadRenameIcon,
} from '@/types';
import { generateId } from '@/utils';

vi.mock('@/utils/db', () => ({
  saveIconDataUrl: vi.fn(),
  getIconDataUrl: vi.fn(async () => 'data:image/png;base64,test'),
  deleteIconBlob: vi.fn(),
  deleteIconBulk: vi.fn(),
}));

const makeIconMeta = (overrides: Partial<IconMeta> = {}): IconMeta => ({
  id: generateId(),
  name: 'test-icon',
  originalName: 'test-icon.png',
  width: 32,
  height: 32,
  addedAt: Date.now(),
  ...overrides,
});

const makeIconItem = (overrides: Partial<IconItem> = {}): IconItem => ({
  ...makeIconMeta(),
  dataUrl: 'data:image/png;base64,test',
  ...overrides,
});

const makeProject = (overrides: Partial<Project> = {}): Project => ({
  id: generateId(),
  name: 'Test Project',
  description: '',
  iconIds: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...overrides,
});

function createTestContext() {
  let projects: Project[] = [];
  let icons: IconMeta[] = [];
  let activeProjectId: string | null = null;
  const toastLog: { type: string; msg: string }[] = [];

  return {
    getProjects: () => projects,
    getIconsMeta: () => icons,
    setProjects: (p: Project[]) => { projects = p; },
    setIconsMeta: (i: IconMeta[]) => { icons = i; },
    setActiveProjectId: (id: string | null) => { activeProjectId = id; },
    getActiveProjectId: () => activeProjectId,
    showToast: {
      success: (msg: string) => toastLog.push({ type: 'success', msg }),
      error: (msg: string) => toastLog.push({ type: 'error', msg }),
      info: (msg: string) => toastLog.push({ type: 'info', msg }),
    },
    persistAll: vi.fn(),
    getState: () => ({ projects, icons, activeProjectId, toastLog }),
    reset: () => {
      projects = [];
      icons = [];
      activeProjectId = null;
      toastLog.length = 0;
    },
  };
}

describe('HistoryManager', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  describe('基本状态管理', () => {
    it('初始化时状态为空', () => {
      const ctx = createTestContext();
      const hm = new HistoryManager(ctx);
      expect(hm.canUndo()).toBe(false);
      expect(hm.canRedo()).toBe(false);
      expect(hm.getUndoLabel()).toBeNull();
      expect(hm.getRedoLabel()).toBeNull();
      expect(hm.getStats()).toEqual({
        pastCount: 0,
        futureCount: 0,
        limit: MAX_HISTORY_LIMIT,
      });
    });

    it('record 后可以撤销，撤销后可以重做', async () => {
      const ctx = createTestContext();
      const project = makeProject();
      ctx.setProjects([project]);
      ctx.setActiveProjectId(project.id);
      const hm = new HistoryManager(ctx);

      const payload: HistoryActionPayloadRenameProject = {
        projectId: project.id,
        oldName: 'Test Project',
        newName: 'Renamed Project',
      };

      await hm.record('RENAME_PROJECT', payload, '重命名项目');
      expect(hm.canUndo()).toBe(true);
      expect(hm.canRedo()).toBe(false);
      expect(hm.getUndoLabel()).toBe('重命名项目');

      const undoResult = await hm.undo();
      expect(undoResult).toBe(true);
      expect(hm.canUndo()).toBe(false);
      expect(hm.canRedo()).toBe(true);
      expect(hm.getRedoLabel()).toBe('重命名项目');
      expect(ctx.getState().projects[0].name).toBe('Test Project');

      const redoResult = await hm.redo();
      expect(redoResult).toBe(true);
      expect(hm.canUndo()).toBe(true);
      expect(hm.canRedo()).toBe(false);
      expect(ctx.getState().projects[0].name).toBe('Renamed Project');
    });

    it('新操作会清空 future 栈', async () => {
      const ctx = createTestContext();
      const project = makeProject();
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      await hm.record('RENAME_PROJECT', {
        projectId: project.id,
        oldName: 'A',
        newName: 'B',
      } as HistoryActionPayloadRenameProject, 'rename1');

      await hm.undo();
      expect(hm.canRedo()).toBe(true);

      await hm.record('RENAME_PROJECT', {
        projectId: project.id,
        oldName: 'A',
        newName: 'C',
      } as HistoryActionPayloadRenameProject, 'rename2');

      expect(hm.canRedo()).toBe(false);
      expect(hm.getStats().futureCount).toBe(0);
    });
  });

  describe('历史记录数量限制', () => {
    it('超过最大限制时丢弃最早的记录', async () => {
      const ctx = createTestContext();
      const project = makeProject();
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      for (let i = 0; i < MAX_HISTORY_LIMIT + 10; i++) {
        await hm.record('RENAME_PROJECT', {
          projectId: project.id,
          oldName: `name-${i}`,
          newName: `name-${i + 1}`,
        } as HistoryActionPayloadRenameProject, `rename-${i}`);
      }

      const stats = hm.getStats();
      expect(stats.pastCount).toBe(MAX_HISTORY_LIMIT);

      const past = hm.getPast();
      expect(past[0].label).toBe(`rename-${10}`);
      expect(past[past.length - 1].label).toBe(`rename-${MAX_HISTORY_LIMIT + 9}`);
    });
  });

  describe('clear', () => {
    it('清空所有历史记录', async () => {
      const ctx = createTestContext();
      const project = makeProject();
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      await hm.record('RENAME_PROJECT', {
        projectId: project.id,
        oldName: 'A',
        newName: 'B',
      } as HistoryActionPayloadRenameProject, 'test');

      await hm.undo();
      expect(hm.canRedo()).toBe(true);

      hm.clear();
      expect(hm.canUndo()).toBe(false);
      expect(hm.canRedo()).toBe(false);
      expect(hm.getStats().pastCount).toBe(0);
      expect(hm.getStats().futureCount).toBe(0);
    });
  });

  describe('订阅机制', () => {
    it('订阅后状态变化会触发通知', async () => {
      const ctx = createTestContext();
      const project = makeProject();
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      let notifyCount = 0;
      const unsubscribe = hm.subscribe(() => {
        notifyCount++;
      });

      await hm.record('RENAME_PROJECT', {
        projectId: project.id,
        oldName: 'A',
        newName: 'B',
      } as HistoryActionPayloadRenameProject, 'test');
      expect(notifyCount).toBeGreaterThan(0);

      const countBefore = notifyCount;
      unsubscribe();
      await hm.record('RENAME_PROJECT', {
        projectId: project.id,
        oldName: 'B',
        newName: 'C',
      } as HistoryActionPayloadRenameProject, 'test2');
      expect(notifyCount).toBe(countBefore);
    });
  });

  describe('RENAME_PROJECT 操作', () => {
    it('撤销和重做能正确恢复项目名称', async () => {
      const ctx = createTestContext();
      const project = makeProject({ name: 'Original' });
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      await hm.record('RENAME_PROJECT', {
        projectId: project.id,
        oldName: 'Original',
        newName: 'Modified',
      } as HistoryActionPayloadRenameProject, '重命名');

      ctx.setProjects(ctx.getProjects().map(p =>
        p.id === project.id ? { ...p, name: 'Modified' } : p
      ));

      await hm.undo();
      expect(ctx.getProjects()[0].name).toBe('Original');

      await hm.redo();
      expect(ctx.getProjects()[0].name).toBe('Modified');
    });
  });

  describe('REORDER_ICONS 操作', () => {
    it('撤销和重做能正确恢复图标顺序', async () => {
      const ctx = createTestContext();
      const iconIds = ['icon-1', 'icon-2', 'icon-3', 'icon-4'];
      const project = makeProject({ iconIds: [...iconIds] });
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      const newOrder = ['icon-3', 'icon-1', 'icon-4', 'icon-2'];

      await hm.record('REORDER_ICONS', {
        projectId: project.id,
        oldOrder: iconIds,
        newOrder,
      } as HistoryActionPayloadReorderIcons, '排序');

      ctx.setProjects(ctx.getProjects().map(p =>
        p.id === project.id ? { ...p, iconIds: newOrder } : p
      ));

      await hm.undo();
      expect(ctx.getProjects()[0].iconIds).toEqual(iconIds);

      await hm.redo();
      expect(ctx.getProjects()[0].iconIds).toEqual(newOrder);
    });
  });

  describe('ADD_ICONS_TO_PROJECT 操作', () => {
    it('撤销能正确移除图标，重做能正确添加图标', async () => {
      const ctx = createTestContext();
      const project = makeProject({ iconIds: ['existing-1'] });
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      const newIconIds = ['new-1', 'new-2'];

      await hm.record('ADD_ICONS_TO_PROJECT', {
        projectId: project.id,
        iconIds: newIconIds,
      } as HistoryActionPayloadAddIconsToProject, '添加图标');

      ctx.setProjects(ctx.getProjects().map(p =>
        p.id === project.id
          ? { ...p, iconIds: [...p.iconIds, ...newIconIds] }
          : p
      ));
      expect(ctx.getProjects()[0].iconIds).toContain('new-1');
      expect(ctx.getProjects()[0].iconIds).toContain('new-2');

      await hm.undo();
      expect(ctx.getProjects()[0].iconIds).toEqual(['existing-1']);

      await hm.redo();
      expect(ctx.getProjects()[0].iconIds).toContain('new-1');
      expect(ctx.getProjects()[0].iconIds).toContain('new-2');
    });
  });

  describe('REMOVE_ICON_FROM_PROJECT 操作', () => {
    it('撤销能正确恢复图标，重做能正确移除图标', async () => {
      const ctx = createTestContext();
      const project = makeProject({ iconIds: ['icon-1', 'icon-2', 'icon-3'] });
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      await hm.record('REMOVE_ICON_FROM_PROJECT', {
        projectId: project.id,
        iconId: 'icon-2',
      } as HistoryActionPayloadRemoveIconFromProject, '移除图标');

      ctx.setProjects(ctx.getProjects().map(p =>
        p.id === project.id
          ? { ...p, iconIds: p.iconIds.filter(id => id !== 'icon-2') }
          : p
      ));
      expect(ctx.getProjects()[0].iconIds).toEqual(['icon-1', 'icon-3']);

      await hm.undo();
      expect(ctx.getProjects()[0].iconIds).toContain('icon-2');

      await hm.redo();
      expect(ctx.getProjects()[0].iconIds).not.toContain('icon-2');
    });
  });

  describe('RENAME_ICON 操作', () => {
    it('撤销和重做能正确恢复图标名称', async () => {
      const ctx = createTestContext();
      const icon = makeIconMeta({ name: 'old-name' });
      ctx.setIconsMeta([icon]);
      const hm = new HistoryManager(ctx);

      await hm.record('RENAME_ICON', {
        iconId: icon.id,
        oldName: 'old-name',
        newName: 'new-name',
      } as HistoryActionPayloadRenameIcon, '重命名图标');

      ctx.setIconsMeta(ctx.getIconsMeta().map(i =>
        i.id === icon.id ? { ...i, name: 'new-name' } : i
      ));

      await hm.undo();
      expect(ctx.getIconsMeta()[0].name).toBe('old-name');

      await hm.redo();
      expect(ctx.getIconsMeta()[0].name).toBe('new-name');
    });
  });

  describe('CREATE_PROJECT 操作', () => {
    it('撤销能正确删除项目，重做能正确恢复项目', async () => {
      const ctx = createTestContext();
      const project = makeProject({ name: 'New Project' });
      ctx.setProjects([project]);
      ctx.setActiveProjectId(project.id);
      const hm = new HistoryManager(ctx);

      await hm.record('CREATE_PROJECT', {
        project,
      }, '创建项目');

      expect(ctx.getProjects().length).toBe(1);

      await hm.undo();
      expect(ctx.getProjects().length).toBe(0);
      expect(ctx.getState().activeProjectId).toBeNull();

      await hm.redo();
      expect(ctx.getProjects().length).toBe(1);
      expect(ctx.getProjects()[0].id).toBe(project.id);
    });
  });

  describe('持久化', () => {
    it('记录操作后 localStorage 中有数据', async () => {
      const ctx = createTestContext();
      const project = makeProject();
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);

      await hm.record('RENAME_PROJECT', {
        projectId: project.id,
        oldName: 'A',
        newName: 'B',
      } as HistoryActionPayloadRenameProject, 'test');

      const stored = localStorage.getItem('css-sprite-tool-history-meta');
      expect(stored).toBeTruthy();
      const parsed = JSON.parse(stored!);
      expect(parsed.past.length).toBe(1);
      expect(parsed.past[0].type).toBe('RENAME_PROJECT');
    });

    it('序列化时剥离 dataUrl 以节省存储空间', async () => {
      const ctx = createTestContext();
      const project = makeProject();
      ctx.setProjects([project]);
      const hm = new HistoryManager(ctx);
      const icon = makeIconItem();

      await hm.record('ADD_ICONS', {
        icons: [icon],
        projectId: project.id,
      }, '添加图标');

      const stored = localStorage.getItem('css-sprite-tool-history-meta');
      expect(stored).toBeTruthy();
      const parsed = JSON.parse(stored!);
      const storedIcon = parsed.past[0].payload.icons[0];
      expect(storedIcon.dataUrl).toBeUndefined();
      expect(storedIcon.id).toBe(icon.id);
      expect(storedIcon.name).toBe(icon.name);
    });
  });

  describe('边界情况', () => {
    it('在没有历史时调用 undo 返回 false', async () => {
      const ctx = createTestContext();
      const hm = new HistoryManager(ctx);
      const result = await hm.undo();
      expect(result).toBe(false);
    });

    it('在没有 future 时调用 redo 返回 false', async () => {
      const ctx = createTestContext();
      const hm = new HistoryManager(ctx);
      const result = await hm.redo();
      expect(result).toBe(false);
    });
  });
});
