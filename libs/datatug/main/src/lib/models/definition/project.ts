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
  readonly databases?: readonly ProjectDatabase[];
  readonly coordination?: ProjectCoordination;
  readonly environmentOrder?: readonly string[];
  id: string;
  title: string;
  access: ProjectAccess;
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
      readonly server: import('./apis/database').IDbServer;
      readonly catalogs?: readonly unknown[];
    }[];
  }[];
}

export interface IProjectSummary extends IProjectBase {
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
