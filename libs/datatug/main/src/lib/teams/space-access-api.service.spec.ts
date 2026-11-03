import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { DatatugApiService } from '../services/base/datatug-api.service';
import {
  SpaceAccessApiService,
  spaceAccessError,
  spaceAccessNeedsFreshPreview,
} from './space-access-api.service';

describe('Space access authenticated command boundary', () => {
  it('captures actor and exact project, sends roles as a set selection and commits only the server preview', () => {
    const post = vi.fn(() => of({}));
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: { post } }],
    });
    const api = TestBed.inject(SpaceAccessApiService);
    const ref = {
      storeId: 'firestore',
      spaceID: 'owning_space',
      projectId: 'p',
    };
    api.state('actor', ref).subscribe();
    api
      .preview('actor', {
        projectRef: ref,
        granteeSpaceID: 'team',
        intent: 'set_roles',
        roles: ['viewer', 'owner'],
      })
      .subscribe();
    api.commit('actor', ref, 'opaque-preview', 'same-operation').subscribe();
    expect(post.mock.calls).toEqual([
      [
        'datatug/projects/space_access',
        { expectedActor: 'actor', projectRef: ref },
      ],
      [
        'datatug/projects/space_access_preview',
        {
          expectedActor: 'actor',
          projectRef: ref,
          granteeSpaceID: 'team',
          intent: 'set_roles',
          roles: ['viewer', 'owner'],
        },
      ],
      [
        'datatug/projects/space_access_commit',
        {
          expectedActor: 'actor',
          projectRef: ref,
          previewID: 'opaque-preview',
          operationID: 'same-operation',
        },
      ],
    ]);
  });
  it('admits only the explicit current actor, project and selected Space', () => {
    const post = vi.fn(() => of({ state: 'admitted' }));
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: { post } }],
    });
    const projectRef = {
      storeId: 'firestore',
      spaceID: 'owner',
      projectId: 'p',
    };
    TestBed.inject(SpaceAccessApiService)
      .admit('actor', projectRef, 'team')
      .subscribe();
    expect(post).toHaveBeenCalledExactlyOnceWith(
      'datatug/projects/space_access_admit',
      { expectedActor: 'actor', projectRef, granteeSpaceID: 'team' },
    );
  });
  it('uses qualified selectors for contact lifecycle without sending UID bindings or member lists', () => {
    const post = vi.fn(() => of({}));
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: { post } }],
    });
    const api = TestBed.inject(SpaceAccessApiService);
    const projectRef = {
      storeId: 'firestore',
      spaceID: 'owning',
      projectId: 'p',
    };
    api
      .preview('actor', {
        projectRef,
        granteeSpaceID: '',
        intent: 'unlink_contact',
        contactRef: { spaceID: 'contact_space', contactID: 'contact' },
      })
      .subscribe();
    expect(post).toHaveBeenCalledWith('datatug/projects/space_access_preview', {
      expectedActor: 'actor',
      projectRef,
      granteeSpaceID: '',
      intent: 'unlink_contact',
      contactRef: { spaceID: 'contact_space', contactID: 'contact' },
    });
  });
  it('maps authorization/capacity/source failures to safe guidance, never raw exception text', () => {
    for (const code of [
      'actor_changed',
      'forbidden',
      'cohort_too_large',
      'capacity_exceeded',
      'last_owner',
      'preview_stale',
      'source_denied',
      'plan_required',
    ]) {
      const error = new HttpErrorResponse({
        status: 409,
        error: { error: { code, message: 'secret credential' } },
      });
      expect(spaceAccessError(error)).not.toContain('secret');
      expect(spaceAccessError(error).length).toBeGreaterThan(20);
      expect(spaceAccessNeedsFreshPreview(error)).toBe(true);
    }
    expect(
      spaceAccessNeedsFreshPreview(new HttpErrorResponse({ status: 503 })),
    ).toBe(false);
    expect(spaceAccessError(new Error('private response'))).not.toContain(
      'private response',
    );
  });
});
