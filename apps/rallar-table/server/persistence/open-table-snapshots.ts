import { tsImport } from 'tsx/esm/api';

import type { TableSnapshotStore } from './table-snapshot-store.ts';

// Load the server module outside Vite's config bundle so workspace aliases and schema URLs resolve at source.
export async function openTableSnapshots(directory: string): Promise<TableSnapshotStore> {
    const snapshots: typeof import('./table-snapshot-store.ts') = await tsImport(
        './table-snapshot-store.ts',
        import.meta.url
    );
    return snapshots.TableSnapshotStore.open(directory);
}
