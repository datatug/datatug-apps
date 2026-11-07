import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatApiAuthTokenBridge, SneatApiService } from '@sneat/api';
import { SneatAuthStateService } from '@sneat/auth-core';
import { SneatUrlOperationBlocker } from '@sneat/core-public';
import { BehaviorSubject, of } from 'rxjs';
import { DatatugApiService } from '../services/base/datatug-api.service';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { DataAccessPageComponent } from './data-access-page.component';
import {
  accessGrantFixture,
  accessProtectionFixture,
} from './data-access.spec-helper';

describe('access mutation initial-auth fence with the real API bridge', () => {
  for (const action of ['request', 'approve', 'configure'] as const) {
    for (const change of [
      'principal',
      'status',
      'space',
      'connection',
    ] as const) {
      it(`cancels ${action} before token B can dispatch after a ${change} change`, async () => {
        const auth = new BehaviorSubject({
          status: 'authenticated',
          user: { uid: 'sam' },
        });
        const params = new BehaviorSubject(
          convertToParamMap({
            spaceId: 'space1',
            storeId: 'firestore',
            projectId: 'project1',
            ...(action === 'approve' ? { accessGrantId: 'request1' } : {}),
          }),
        );
        const query = new BehaviorSubject(
          convertToParamMap({ connectionId: 'source1' }),
        );
        const bridge = new SneatApiAuthTokenBridge();
        bridge.setExplicitToken('token-A');
        const http = {
          get: vi.fn((url: string) =>
            of(
              url.endsWith('/protection')
                ? { ...accessProtectionFixture(), canConfigure: true }
                : {
                    grants: [{ ...accessGrantFixture(), canApprove: true }],
                    serverTime: '2026-10-30T14:00:00Z',
                  },
            ),
          ),
          post: vi.fn(() => of(accessGrantFixture())),
        };
        const transport = new SneatApiService(
          http as unknown as HttpClient,
          bridge,
          'http://fixture/v0/',
          { isBlocked: () => false } as unknown as SneatUrlOperationBlocker,
        );
        TestBed.configureTestingModule({
          imports: [DataAccessPageComponent],
          providers: [
            provideRouter([]),
            {
              provide: ActivatedRoute,
              useValue: {
                // Ionic's injected proxy is absent from the real router tree.
                // A Space switch must fence requests on this direct stream.
                pathFromRoot: [],
                paramMap: params,
                queryParamMap: query,
                snapshot: {
                  queryParamMap: query.value,
                  data: { newAccessRequest: action === 'request' },
                },
              },
            },
            { provide: SneatAuthStateService, useValue: { authState: auth } },
            { provide: DatatugApiService, useValue: transport },
            {
              provide: ProjectQueryApiService,
              useValue: {
                connectionCatalog: () =>
                  of({ connections: [{ id: 'source1' }, { id: 'source2' }] }),
              },
            },
          ],
        });
        const fixture = TestBed.createComponent(DataAccessPageComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance['form'].controls.reason.setValue(
          'Original private draft',
        );
        fixture.componentInstance['note'].setValue('Original private note');
        const pendingIdentity = bridge.beginAuthentication();
        const pending =
          action === 'request'
            ? fixture.componentInstance['submit']()
            : action === 'configure'
              ? fixture.componentInstance['configure']()
              : fixture.componentInstance['decide']('approve');
        expect(http.post).not.toHaveBeenCalled();
        if (change === 'principal')
          auth.next({ status: 'authenticating', user: { uid: 'priya' } });
        if (change === 'status')
          auth.next({ status: 'authenticating', user: { uid: 'sam' } });
        if (change === 'space')
          params.next(
            convertToParamMap({
              spaceId: 'space2',
              storeId: 'firestore',
              projectId: 'project1',
            }),
          );
        if (change === 'connection')
          query.next(convertToParamMap({ connectionId: 'source2' }));
        // Deliberately resolve B immediately, without waiting for Angular effects.
        pendingIdentity.resolve('token-B');
        await pending;
        await fixture.whenStable();
        expect(http.post).not.toHaveBeenCalled();
        if (change !== 'status') {
          expect(fixture.componentInstance['form'].controls.reason.value).toBe(
            '',
          );
          expect(fixture.componentInstance['note'].value).toBe('');
        }
        fixture.destroy();
      });
    }
  }
});
