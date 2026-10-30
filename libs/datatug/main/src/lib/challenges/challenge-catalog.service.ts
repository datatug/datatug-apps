import { Injectable, inject } from '@angular/core';
import { Observable, catchError, defer, forkJoin, map, of, switchMap } from 'rxjs';
import { formatGithubProjectId, readGithubProjectIdDetail } from '@datatug/project-address';
import type { IProjectRef } from '../core/project-context';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { githubProjectAddressForRef } from '../services/project/project-assets-read.service';
import { projectPageHref, withQuery } from '../nav/project-page-href';

/**
 * A generic project-content inventory of published challenge revisions.
 * Entries are discovered under the project's own `challenges/` folder at one
 * resolved commit, and every link pins that exact commit. This is deliberately
 * business-neutral: no challenge id is known here.
 */

export interface ChallengeCatalogEntry {
  readonly challengeId: string;
  readonly revision: number;
  readonly commit: string;
  readonly href: string;
}

const GITHUB_STORES = new Set(['github', 'github.com']);
const MAX_CHALLENGE_FOLDERS = 20;
const MAX_REVISIONS = 50;
const REVISION_FILE = /^([0-9]{1,7})\.json$/u;

@Injectable({ providedIn: 'root' })
export class ChallengeCatalogService {
  private readonly github = inject(GithubProjectReaderService);

  public list(ref: IProjectRef | undefined): Observable<{
    readonly entries: readonly ChallengeCatalogEntry[];
    readonly error?: string;
  }> {
    if (ref === undefined || !GITHUB_STORES.has(ref.storeId))
      return of({ entries: [] });
    return defer(() => {
      // A GitHub-looking id never bypasses the authority it declares: this
      // catalog reads public git refs only, so cloud/local transport or a Space
      // is refused explicitly instead of falling through to browser GitHub.
      if (ref.projectApi !== undefined || ref.spaceID !== undefined) {
        return of({
          entries: [] as readonly ChallengeCatalogEntry[],
          error:
            'Challenges can be listed only from the pinned public GitHub project, not from a cloud, local or Space authority.',
        });
      }
      const addressed = githubProjectAddressForRef(ref);
      const detail = readGithubProjectIdDetail(addressed);
      if (!detail.ok) throw new Error('The project address is not a GitHub project.');
      return this.github.readInfo(addressed).pipe(
        switchMap((info) => {
          if (!info.commit)
            return of({
              entries: [] as readonly ChallengeCatalogEntry[],
              error: `The project revision could not be pinned (${info.state}). Open the project again to retry.`,
            });
          const commit = info.commit.toLowerCase();
          const projectId = formatGithubProjectId({ ...detail.id, ref: commit });
          const canonicalRef: IProjectRef = {
            storeId: 'github.com',
            projectId,
          };
          return this.github.listDirectory(projectId, 'challenges').pipe(
            switchMap((folders) => {
              const challengeFolders = folders
                .filter((folder) => folder.type === 'dir')
                .slice(0, MAX_CHALLENGE_FOLDERS);
              if (!challengeFolders.length) return of([]);
              return forkJoin(
                challengeFolders.map((folder) =>
                  this.github
                    .listDirectory(projectId, `challenges/${folder.name}`)
                    .pipe(
                      map((files) =>
                        files
                          .filter((file) => file.type === 'file')
                          .map((file) => REVISION_FILE.exec(file.name))
                          .filter((match): match is RegExpExecArray => match !== null)
                          .map((match) => Number(match[1]))
                          .filter(
                            (revision) =>
                              Number.isSafeInteger(revision) && revision > 0,
                          )
                          .sort((a, b) => b - a)
                          .slice(0, MAX_REVISIONS)
                          .map((revision): ChallengeCatalogEntry => {
                            const href = projectPageHref(canonicalRef, [
                              'challenge',
                              folder.name,
                              'v',
                              String(revision),
                            ]);
                            return {
                              challengeId: folder.name,
                              revision,
                              commit,
                              href: withQuery(href, `commit=${commit}`),
                            };
                          }),
                      ),
                    ),
                ),
              );
            }),
            map((groups) => ({
              entries: groups
                .flat()
                .sort(
                  (a, b) =>
                    a.challengeId.localeCompare(b.challengeId) ||
                    b.revision - a.revision,
                ),
            })),
          );
        }),
        catchError((error: unknown) =>
          of({
            entries: [] as readonly ChallengeCatalogEntry[],
            error:
              error instanceof Error
                ? error.message
                : 'Challenges could not be listed for this project.',
          }),
        ),
      );
    });
  }

  /** Kept explicit so a UI never mistakes an empty folder for an unavailable project. */
  public listResult(ref: IProjectRef | undefined): Observable<{
    readonly entries: readonly ChallengeCatalogEntry[];
    readonly error?: string;
  }> {
    return this.list(ref);
  }
}
