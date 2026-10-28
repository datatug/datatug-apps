import { describe, expect, it } from 'vitest';
import { datatugRoutes } from '../routes/datatug-routing.module';
import { walkthroughStoryEntryRoutes } from './walkthrough-story-entry.routes';

const STORY_ENTRY_PATH = 'stories/:storyId/v/:revision/cases/:chapter';

describe('walkthrough story entry route table', () => {
  it('is mounted once as a top-level public route of the main app module', () => {
    const mounted = datatugRoutes.filter(
      (route) => route.path === STORY_ENTRY_PATH,
    );

    expect(mounted).toHaveLength(1);
    expect(mounted[0].loadComponent).toBeTypeOf('function');
    expect(walkthroughStoryEntryRoutes.map((route) => route.path)).toEqual([
      STORY_ENTRY_PATH,
    ]);
  });
});
