import { defineConfig } from '@playwright/test';
import watchConfig from './playwright.watch-cloud.config';

// Reuse the owned, isolated Auth/Firestore and preview processes. No Watch API is called.
export default defineConfig({
  ...watchConfig,
  testMatch: 'teams.spec.ts',
  outputDir: '../../coverage/apps/datatug-teams/results',
});
