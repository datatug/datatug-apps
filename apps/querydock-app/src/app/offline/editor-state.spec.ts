import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  QueryDockWorkspaceController,
  type QueryDockDraftWorkspace,
} from '@datatug/querydock';
import { LocalWorkspaceController } from '@datatug/querydock-ui/controller';
import { AlertController } from '@ionic/angular';
import { SAMPLE_SNAPSHOT } from '../sample';
import { EditorRepository, OfflineEditor, editorState } from './editor-state';

async function setup(factory = new IDBFactory(), drafts?: unknown) {
  let saved = drafts ?? null;
  const repository = {
    load: async () => saved as QueryDockDraftWorkspace | null,
    save: async (value: QueryDockDraftWorkspace) => {
      saved = value;
    },
    close() {
      /* Memory-only valid draft transport. */
    },
  };
  const workspace = new QueryDockWorkspaceController(
    repository,
    SAMPLE_SNAPSHOT,
  );
  await workspace.initialize();
  const controller = new LocalWorkspaceController(
    workspace,
    {} as AlertController,
  );
  const editor = new OfflineEditor(controller, new EditorRepository(factory));
  await editor.initialize();
  return { workspace, controller, editor, saved: () => saved, factory };
}
describe('local full editor persistence', () => {
  it('restores invalid number and column JSON without running or replacing the last valid draft', async () => {
    const first = await setup();
    first.workspace.updateQuery((query) => ({
      ...query,
      sql: 'SELECT :minimum;',
      parameters: { minimum: { type: 'number', value: 1 } },
    }));
    first.controller.setParameterValue('minimum', 'not a number');
    first.controller.mappingBuffer.set('[invalid JSON');
    first.controller.mappingError.set('Invalid columns');
    first.editor.changed();
    await first.editor.flush();
    expect(first.editor.status()).toBe('saved');
    expect(await first.editor.canReload()).toBe(false);
    first.editor.dispose();
    const reopened = await setup(first.factory, first.saved());
    expect(reopened.controller.parameterBuffers()['minimum']).toBe(
      'not a number',
    );
    expect(reopened.controller.parameterErrors()['minimum']).toBeTruthy();
    expect(reopened.controller.mappingBuffer()).toBe('[invalid JSON');
    expect(reopened.workspace.running()).toBeNull();
    expect(reopened.workspace.query().parameters['minimum']).toEqual({
      type: 'number',
      value: 1,
    });
  });
  it('preserves structurally safe but invalid snapshot names and SQL text locally', async () => {
    const first = await setup();
    first.workspace.update((snapshot) => ({
      ...snapshot,
      title: '',
      schemaSql: '-- raw schema',
    }));
    first.editor.changed();
    await first.editor.flush();
    expect(first.workspace.validationError()).toBeTruthy();
    const reopened = await setup(first.factory, first.saved());
    expect(reopened.workspace.snapshot().title).toBe('');
    expect(reopened.workspace.snapshot().schemaSql).toBe('-- raw schema');
    expect(reopened.workspace.validationError()).toBeTruthy();
  });
  it('requires a current full state receipt including selected query and raw-only generation', async () => {
    const first = await setup();
    expect(await first.editor.canReload()).toBe(true);
    first.controller.parameterBuffers.set({ raw: 'raw-only edit' });
    first.editor.changed();
    await first.editor.flush();
    expect(await first.editor.canReload()).toBe(true);
    first.workspace.mutate((drafts) =>
      drafts.createQuery('Second offline query', 'SELECT 2;'),
    );
    first.editor.changed();
    await first.editor.flush();
    const selected = first.workspace.snapshot().activeQueryId;
    const reopened = await setup(first.factory, first.saved());
    expect(reopened.workspace.snapshot().activeQueryId).toBe(selected);
    first.workspace.running.set('query');
    expect(await first.editor.canReload()).toBe(false);
  });
  it('rejects cross-tab writes and stale valid-base recovery without overwriting either record', async () => {
    const factory = new IDBFactory(),
      first = await setup(factory);
    const second = await setup(factory, first.saved());
    await first.editor.flush();
    expect(await second.editor.flush()).toBe(false);
    expect(second.editor.status()).toBe('error');
    first.workspace.updateQuery((query) => ({ ...query, sql: 'SELECT 99;' }));
    await first.workspace.drafts.flush();
    const stale = await setup(factory, first.saved());
    expect(stale.editor.status()).toBe('error');
    expect(stale.workspace.query().sql).toBe('SELECT 99;');
  });
  it('rejects unknown fields, unsafe structures and excessive recovery input', () => {
    const state = {
      snapshot: SAMPLE_SNAPSHOT,
      parameters: {},
      mapping: null,
      seedTable: 0,
    };
    expect(() => editorState({ ...state, source: 'unexpected' })).toThrow();
    expect(() =>
      editorState({ ...state, snapshot: { ...SAMPLE_SNAPSHOT, queries: [] } }),
    ).toThrow();
    expect(() =>
      editorState({ ...state, mapping: 'x'.repeat(2 * 1024 ** 2) }),
    ).toThrow();
    expect(() =>
      editorState({ ...state, parameters: { 'invalid/name': 'unsafe' } }),
    ).toThrow();
  });
});

describe('storage failure and reload races', () => {
  it('does not replace valid drafts or admit a reload on quota failure', async () => {
    const first = await setup();
    const repository = new EditorRepository(new IDBFactory());
    const editor = new OfflineEditor(first.controller, repository);
    await editor.initialize();
    repository.transaction = async () => {
      throw new DOMException('Full', 'QuotaExceededError');
    };
    const before = first.saved();
    first.controller.mappingBuffer.set('raw invalid columns');
    expect(await editor.flush()).toBe(false);
    expect(editor.status()).toBe('error');
    expect(first.saved()).toEqual(before);
    expect(await editor.canReload()).toBe(false);
    expect(first.controller.mappingBuffer()).toBe('raw invalid columns');
  });
  it('rejects an A-to-B-to-A raw edit generation while persistence is pending', async () => {
    const first = await setup();
    const repository = new EditorRepository(new IDBFactory());
    const editor = new OfflineEditor(first.controller, repository);
    await editor.initialize();
    const original = repository.transaction.bind(repository);
    let release = () => {
      /* Replaced when the write starts. */
    };
    let started = () => {
      /* Replaced below. */
    };
    const pending = new Promise<void>((resolve) => {
      started = resolve;
    });
    repository.transaction = async (write) => {
      if (write) {
        started();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return original(write);
    };
    const reload = editor.canReload();
    await pending;
    editor.changed(true);
    editor.changed(true);
    release();
    expect(await reload).toBe(false);
    editor.dispose();
  });
});

describe('asynchronous recovery admission', () => {
  it('keeps raw input typed during a held storage read and leaves stored recovery intact', async () => {
    const first = await setup();
    first.workspace.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 11 AS stored;',
    }));
    first.editor.changed();
    await first.editor.flush();
    const second = await setup(new IDBFactory(), first.saved());
    const repository = new EditorRepository(first.factory),
      read = repository.transaction.bind(repository);
    let release = () => {
      /* Assigned by the held read. */
    };
    let started = () => {
      /* Assigned below. */
    };
    const held = new Promise<void>((resolve) => {
      started = resolve;
    });
    repository.transaction = async (write) => {
      const result = await read(write);
      started();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return result;
    };
    const editor = new OfflineEditor(second.controller, repository);
    const restoring = editor.initialize();
    await held;
    second.workspace.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 23 AS live;',
    }));
    second.controller.parameterBuffers.set({ raw: 'live invalid input' });
    editor.changed(true);
    release();
    await restoring;
    expect(second.workspace.query().sql).toBe('SELECT 23 AS live;');
    expect(second.controller.parameterBuffers()).toEqual({
      raw: 'live invalid input',
    });
    expect(editor.status()).toBe('error');
    const preserved = await new EditorRepository(first.factory).transaction();
    expect(
      preserved?.state.snapshot.queries.find(
        (query) => query.id === preserved.state.snapshot.activeQueryId,
      )?.sql,
    ).toBe('SELECT 11 AS stored;');
  });
});

describe('recovery disposal fencing', () => {
  it('does not restore or mark saved after disposal during the held read', async () => {
    const first = await setup();
    await first.editor.flush();
    const repository = new EditorRepository(first.factory),
      read = repository.transaction.bind(repository);
    let release = () => {
        /* Assigned below. */
      },
      started = () => {
        /* Assigned below. */
      };
    const held = new Promise<void>((resolve) => {
      started = resolve;
    });
    repository.transaction = async (write) => {
      const result = await read(write);
      started();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return result;
    };
    const second = await setup(new IDBFactory(), first.saved());
    const editor = new OfflineEditor(second.controller, repository);
    const pending = editor.initialize();
    await held;
    editor.dispose();
    second.workspace.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 41 AS after_disposal;',
    }));
    release();
    await pending;
    expect(second.workspace.query().sql).toBe('SELECT 41 AS after_disposal;');
    expect(editor.status()).toBe('loading');
    expect(await editor.canReload()).toBe(false);
  });
});
