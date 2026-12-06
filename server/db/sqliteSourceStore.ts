import type { DatabaseSync } from 'node:sqlite';
import { SYNC_SOURCE } from '../../src/syncTypes';
import { loadLegacyLxnsBinding, validateSavedSource, type SavedSource, type SourceStore } from '../store';
import { localTransaction, withLocalDatabase } from './sqlite';

export class SqliteSourceStore implements SourceStore {
  constructor(private readonly db: DatabaseSync, private readonly directory: string) {}

  async initialize(): Promise<void> {
    const migrationsDone = () => this.db.prepare('SELECT sources_migrated FROM workspace WHERE id = 1').get()?.sources_migrated === 1;
    if (withLocalDatabase(migrationsDone)) return;
    const state = await loadLegacyLxnsBinding(this.directory);
    localTransaction(this.db, () => {
      if (migrationsDone()) return;
      this.db.prepare('INSERT INTO source_states (source, state) VALUES (?, ?) ON CONFLICT(source) DO NOTHING')
        .run(SYNC_SOURCE, JSON.stringify(state));
      this.db.exec('UPDATE workspace SET sources_migrated = 1 WHERE id = 1');
    });
  }

  async load(source: typeof SYNC_SOURCE): Promise<SavedSource> {
    return withLocalDatabase(() => {
      const row = this.db.prepare('SELECT state FROM source_states WHERE source = ?').get(source);
      if (!row) return { binding: null, lastAttemptAt: null, lastSuccessAt: null };
      return validateSavedSource(JSON.parse(row.state as string));
    });
  }

  async save(source: typeof SYNC_SOURCE, state: SavedSource): Promise<void> {
    validateSavedSource(state);
    withLocalDatabase(() => this.db.prepare(`
      INSERT INTO source_states (source, state) VALUES (?, ?)
      ON CONFLICT(source) DO UPDATE SET state = excluded.state
    `).run(source, JSON.stringify(state)));
  }
}
