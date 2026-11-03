import { Observable, throwError } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, map } from 'rxjs/operators';
import { buildAgentUrl } from './agent-url';
import { IGridColumn, IGridDef } from '@sneat/grid';
import { storeCanProvideListOfProjects } from '@sneat/core';
import { IRecordset } from '../../dto/execute';
import { IParameter } from '../../models/definition/parameter';
import { IProjectBase } from '../../models/definition/project';
import { projectsBriefFromDictToFlatList } from '../../models/interfaces';
import { LocalProjectApiService } from '../project/local-project-api.service';
import {
  DatatugUserService,
  IDatatugUserState,
} from '../base/datatug-user-service';

@Injectable()
export class DatatugStoreService {
  private readonly http = inject(HttpClient);
  private readonly datatugUserService = inject(DatatugUserService);
  private readonly localProjects = inject(LocalProjectApiService);

  private datatugUserState?: IDatatugUserState;

  constructor() {
    const datatugUserService = this.datatugUserService;
    datatugUserService.datatugUserState.subscribe({
      next: (datatugUserState) => {
        this.datatugUserState = datatugUserState;
      },
    });
  }

  public getProjects(storeId: string): Observable<IProjectBase[]> {
    if (!storeId) {
      return throwError(() => 'Parameter "storeId" is required');
    }
    if (!storeCanProvideListOfProjects(storeId)) {
      return this.datatugUserService.datatugUserState.pipe(
        map((datatugUserState) => {
          const result: IProjectBase[] = [];
          //
          const stores = datatugUserState.record?.datatug?.stores;
          const store = stores && stores[storeId];
          projectsBriefFromDictToFlatList(store?.projects).forEach((p) => {
            result.push(p as IProjectBase); // TODO: casting is dirty hack
          });
          //
          result.push({
            id: 'demo-project',
            title: 'Demo project',
            access: 'public',
          });
          return result;
        }),
      );
    }
    // A fresh registry read includes archived projects and sees creates/restores from another tab.
    return this.localProjects.registry(storeId).pipe(
      map((registry) => [...registry.projects]),
      catchError((error) => {
        // The owner registry can refuse an otherwise valid paired viewer. The
        // same agent still authorizes its ordinary active-project projection.
        // Missing registry endpoints retain the existing older-agent path.
        if (
          error?.status !== 403 &&
          error?.status !== 404 &&
          error?.status !== 501
        )
          return throwError(() => error);
        return this.http.get<IProjectBase[]>(
          buildAgentUrl(storeId, '/projects/projects_summary'),
        );
      }),
    );
  }
}

export const recordsetToGridDef = (
  recordset: IRecordset,
  hideColumns?: string[],
): IGridDef | undefined => {
  if (!recordset.result) {
    return undefined;
  }
  const columns = recordset.result.columns
    .map((c, i) => ({ c, i }))
    .filter((col) => {
      const { c } = col;
      if (
        !c?.name ||
        (hideColumns && c?.name && hideColumns.includes(c.name))
      ) {
        return false;
      }
      const colDef = recordset.def?.columns?.find(
        (cDef: { name: unknown }) => cDef.name === c.name,
      );
      return !colDef?.hideIf?.parameters?.find((pId: string) =>
        recordset.parameters?.find(
          (p: IParameter) => p.id === pId && p.value !== undefined,
        ),
      );
    })
    .map((col) => {
      const { c } = col;
      const gridCol: IGridColumn = {
        field: '' + col.i,
        colName: c.name,
        dbType: c.dbType,
        title: c.name,
      };
      return gridCol;
    });
  const reducer = (r: Record<string, unknown>, v: unknown, i: number) => {
    r['' + i] = v;
    return r;
  };
  const gridDef: IGridDef = {
    columns,
    rows: recordset.result.rows?.map((row) => row.reduce(reducer, {})),
  };
  return gridDef;
};
