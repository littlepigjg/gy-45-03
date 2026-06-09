export interface IconMeta {
  id: string;
  name: string;
  originalName: string;
  width: number;
  height: number;
  addedAt: number;
}

export interface IconItem extends IconMeta {
  dataUrl: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  iconIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SpriteConfig {
  columns: number;
  spacing: number;
  bgColor: string;
  classPrefix: string;
  retina: boolean;
}

export interface IconPosition {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpriteResult {
  imageDataUrl: string;
  cssCode: string;
  scssCode: string;
  iconPositions: IconPosition[];
  totalWidth: number;
  totalHeight: number;
  cellWidth: number;
  cellHeight: number;
}

export interface SplitConfig {
  rows: number;
  columns: number;
  iconWidth: number;
  iconHeight: number;
  spacing: number;
  padding: number;
}

export interface SplitIcon {
  index: number;
  dataUrl: string;
  width: number;
  height: number;
  name: string;
}

export type HistoryActionType =
  | 'ADD_ICONS'
  | 'REMOVE_ICON'
  | 'RENAME_PROJECT'
  | 'REORDER_ICONS'
  | 'MOVE_ICONS_BETWEEN_PROJECTS'
  | 'CREATE_PROJECT'
  | 'DELETE_PROJECT'
  | 'ADD_ICONS_TO_PROJECT'
  | 'REMOVE_ICON_FROM_PROJECT'
  | 'RENAME_ICON';

export interface HistoryActionPayloadAddIcons {
  icons: IconItem[];
  projectId: string;
}

export interface HistoryActionPayloadRemoveIcon {
  icon: IconItem;
  projectIds: string[];
}

export interface HistoryActionPayloadRenameProject {
  projectId: string;
  oldName: string;
  newName: string;
}

export interface HistoryActionPayloadReorderIcons {
  projectId: string;
  oldOrder: string[];
  newOrder: string[];
}

export interface HistoryActionPayloadMoveIconsBetweenProjects {
  sourceProjectId: string;
  targetProjectId: string;
  iconIds: string[];
}

export interface HistoryActionPayloadCreateProject {
  project: Project;
}

export interface HistoryActionPayloadDeleteProject {
  project: Project;
  icons: IconItem[];
}

export interface HistoryActionPayloadAddIconsToProject {
  projectId: string;
  iconIds: string[];
}

export interface HistoryActionPayloadRemoveIconFromProject {
  projectId: string;
  iconId: string;
}

export interface HistoryActionPayloadRenameIcon {
  iconId: string;
  oldName: string;
  newName: string;
}

export type HistoryActionPayload =
  | HistoryActionPayloadAddIcons
  | HistoryActionPayloadRemoveIcon
  | HistoryActionPayloadRenameProject
  | HistoryActionPayloadReorderIcons
  | HistoryActionPayloadMoveIconsBetweenProjects
  | HistoryActionPayloadCreateProject
  | HistoryActionPayloadDeleteProject
  | HistoryActionPayloadAddIconsToProject
  | HistoryActionPayloadRemoveIconFromProject
  | HistoryActionPayloadRenameIcon;

export interface HistoryAction {
  id: string;
  type: HistoryActionType;
  payload: HistoryActionPayload;
  timestamp: number;
  label: string;
}

export interface HistoryState {
  past: HistoryAction[];
  future: HistoryAction[];
}
