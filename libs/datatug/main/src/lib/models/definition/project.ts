import { Board } from '@datatug/board-models';
import { IStore } from './store';
import { IEnvironmentFull } from './environments';
import { IDbModelFull } from './dbmodels';
import { IProjDbServerFull } from './apis/database';
import { IParameterDef } from './parameter';

export type ProjectAccess = 'private' | 'protected' | 'public';

export enum ProjectItem {
  agent = 'agent',
  dbModel = 'dbModel',
  environment = 'environment',
  entity = 'entity',
  Board = 'board',
  query = 'query',
  variable = 'variable',
}

export type ProjectItemType = `${ProjectItem}`;

export interface ProjectCoordination {
  readonly endpoint: string;
  readonly namespace: string;
}

export interface ProjectDatabase {
  readonly id: string;
  readonly title?: string;
  readonly connectionId: string;
  readonly ovdb: { readonly baseUrl: string; readonly databaseId: string };
}

export interface IProjectBase {
  readonly archived?: boolean;
  readonly cloneSource?: ProjectCloneSource;
  readonly databases?: readonly ProjectDatabase[];
  readonly coordination?: ProjectCoordination;
  readonly environmentOrder?: readonly string[];
  id: string;
  title: string;
  access: ProjectAccess;
}

/** Server-recorded provenance of the exact repository revision used for a project copy. */
export interface ProjectCloneSource {
  readonly repositoryID: number;
  readonly owner: string;
  readonly name: string;
  readonly folder: string;
  readonly branch: string;
  readonly commit: string;
  readonly tree: string;
  readonly version: string;
  readonly versionStatus: 'declared' | 'unavailable';
}

/** Validate persisted provenance before showing it as a verified source. */
export function readProjectCloneSource(
  value: unknown,
): ProjectCloneSource | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Partial<ProjectCloneSource>;
  if (
    !Number.isSafeInteger(source.repositoryID) ||
    (source.repositoryID ?? 0) <= 0 ||
    ![source.owner, source.name].every(
      (v) => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(v),
    ) ||
    typeof source.folder !== 'string' ||
    !source.folder ||
    source.folder.length > 256 ||
    source.folder
      .split('/')
      .some(
        (v) => !v || v === '.' || v === '..' || !/^[A-Za-z0-9_.-]+$/.test(v),
      ) ||
    typeof source.branch !== 'string' ||
    !source.branch ||
    source.branch.length > 255 ||
    ![source.commit, source.tree].every(
      (v) => typeof v === 'string' && /^[0-9a-f]{40}$/i.test(v),
    ) ||
    typeof source.version !== 'string' ||
    source.version.length > 256 ||
    !(
      (source.versionStatus === 'declared' && source.version.trim()) ||
      (source.versionStatus === 'unavailable' && source.version === '')
    )
  )
    return undefined;
  return source as ProjectCloneSource;
}

export interface IProjectFull extends IProjectBase {
  readonly boards?: readonly Board[];
  environments?: IEnvironmentFull[];
  dbModels?: IDbModelFull[];
  /** Legacy project-full response shape retained for older agents. */
  dbServers?: IProjDbServerFull[];
  /** Current datatug.Project wire shape returned by project_full. */
  dbDrivers?: readonly {
    readonly id: string;
    readonly servers?: readonly {
      readonly id?: string;
      readonly archived?: boolean;
      readonly server: import('./apis/database').IDbServer;
      readonly catalogs?: readonly unknown[];
    }[];
  }[];
}

export interface IProjectSummary extends IProjectBase {
  /** Browser discovery state; never a persisted archive claim or an access restriction. */
  readonly archiveDiscoveryStatus?: 'pending' | 'unavailable' | 'ready';
  /**
   * Set on a project `create_cloud_project` made in its own Space (backend REQ dedicated-space-mark). Absent means
   * "not a DataTug Cloud project": the Overview then keeps the legacy Space behaviour.
   */
  readonly dedicatedSpace?: boolean;
  readonly boards?: IProjBoard[];
  readonly dbModels?: IProjDbModelBrief[];
  readonly entities?: IProjEntity[];
  readonly environments?: IProjEnv[];
  readonly agents?: IStore[];
  readonly tags?: Record<string, number>;
  readonly default?: {
    readonly agent?: string;
  };
}

export interface IProjItemBrief {
  readonly archived?: boolean;
  id: string;
  title?: string;
}

export interface IProjItemsFolder {
  id: string;
  folders?: IProjItemsFolder[];
  items?: IProjItemBrief[];
}

// Mirrors `ProjBoardBrief` (datatug-core's boards.go) field for field:
// `ProjItemBrief` + `parameters` + `requiredParams`.
export interface IProjBoard extends IProjItemBrief {
  tags?: string[];
  /** Authoritative provider metadata, when available; never inferred from list order. */
  updatedAt?: string;
  parameters?: IParameterDef[];
  requiredParams?: string[][];
}

export interface IProjDbModelBrief extends IProjItemBrief {
  numberOf?: IProjDbModelNumbers;
}

export interface IProjDbModelNumbers {
  schemas?: number;
  tables?: number;
  views?: number;
}

export type IProjEntity = IProjItemBrief;

export type IProjEnv = IProjItemBrief;

export interface IProjectApp {
  id: string;
  name: string;
}

export interface IApiDefinition {
  type: 'web' | 'db';
  id: string;
  title?: string;
  tags?: string[];
  endpointPattern?: string;
  server?: { host: string; port: number };
}

export type FieldType = string | number;

export type IDefaultValues = Record<string, Record<string, FieldType>>;
