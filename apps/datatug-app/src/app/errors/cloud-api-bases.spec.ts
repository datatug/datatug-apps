import { TestBed } from '@angular/core/testing';
import {
  friendlyError,
  isCloudApiAddress,
  registerCloudApiBases,
} from '@datatug/friendly-error';
import { DefaultSneatAppApiBaseUrl, SneatApiBaseUrl } from '@sneat/api';
import { DatatugApiBaseUrls } from '@sneat/datatug-semantic';
import { provideCloudApiBases } from './cloud-api-bases';

describe('provideCloudApiBases', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    registerCloudApiBases([]);
  });

  it('names the production API (DefaultSneatAppApiBaseUrl) DataTug Cloud, and still not GitHub or Firebase', () => {
    TestBed.configureTestingModule({ providers: [provideCloudApiBases()] });
    TestBed.inject(DatatugApiBaseUrls);
    expect(isCloudApiAddress(`${DefaultSneatAppApiBaseUrl}datatug/x`)).toBe(
      true,
    );
    const e = friendlyError({
      status: 503,
      url: `${DefaultSneatAppApiBaseUrl}datatug/projects/project_access`,
    });
    expect(e.title).toBe('DataTug Cloud had a problem');
    expect(isCloudApiAddress('https://github.com/v0/x')).toBe(false);
    expect(isCloudApiAddress('https://hacker-news.firebaseio.com/v0/x')).toBe(
      false,
    );
  });

  it('names the configured tunnel, local-dev and failover bases too', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: SneatApiBaseUrl, useValue: '//tunnel.ngrok.example/v0/' },
        {
          provide: DatatugApiBaseUrls,
          useValue: ['https://api.datatug.app/v0/', 'https://api2.datatug.app/v0/'],
        },
        provideCloudApiBases(),
      ],
    });
    TestBed.inject(DatatugApiBaseUrls);
    for (const url of [
      'https://tunnel.ngrok.example/v0/datatug/x',
      'https://api2.datatug.app/v0/datatug/x',
    ])
      expect(isCloudApiAddress(url), url).toBe(true);
    expect(isCloudApiAddress('https://local-api.sneat.ws/v0/x')).toBe(false);
  });
});
