import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import { DatatugApiService } from '../services/base/datatug-api.service';
import {
  componentInstallation,
  componentVersion,
  ShippingComponentApiService,
  ShippingComponentInstallation,
  ShippingComponentVersion,
} from './shipping-component-api.service';
import backend from './testdata/backend-shipping-component.json';

// Generated from the released backend's actual bundled artifact; these values
// deliberately do not import the client's expected commit or definition IDs.
const installed = () =>
  structuredClone(backend.installation) as ShippingComponentInstallation;
const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'training' };

describe('shipping component released backend contract', () => {
  it('accepts the backend descriptor and complete installation through the service', async () => {
    const api = {
      get: vi.fn(() => of(structuredClone(backend.current))),
      post: vi.fn(() => of(installed())),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: api }],
    });
    const service = TestBed.inject(ShippingComponentApiService);
    const state = await firstValueFrom(service.current(ref));
    expect(state.available).toEqual(backend.current.available);
    expect(state.exists).toBe(false);
    const receipt = await firstValueFrom(
      service.install(
        ref,
        {
          spaceID: 'space',
          projectId: 'training',
          sourceId: 'shipping-working-copy',
          environment: 'demo',
          operationId: backend.installation.operationId,
          componentId: 'shipping-investigation',
          version: 1,
          componentDigest: backend.current.available.digest,
        },
        backend.installation.actorId,
      ),
    );
    expect(receipt).toEqual(backend.installation);
    expect(receipt.queryIds).toContain('shipping/events-comparison');
  });

  it('rejects the previous deployed pin instead of weakening provenance validation', () => {
    expect(() =>
      componentVersion({
        ...backend.current.available,
        sourceCommit: 'cb841345e88d01229857b2bdb51cc07f4ef4bec7',
      } as unknown as ShippingComponentVersion),
    ).toThrow('could not be verified');
  });

  it.each(['missing', 'extra', 'duplicate'])(
    'rejects an installation with %s definition IDs',
    (kind) => {
      const value = installed();
      if (kind === 'missing')
        value.queryIds = value.queryIds.filter(
          (id) => id !== 'shipping/events-comparison',
        );
      if (kind === 'extra') value.queryIds.push('shipping/unexpected');
      if (kind === 'duplicate') value.queryIds[0] = 'shipping/events';
      expect(() => componentInstallation(value)).toThrow(
        'could not be verified',
      );
    },
  );
});
