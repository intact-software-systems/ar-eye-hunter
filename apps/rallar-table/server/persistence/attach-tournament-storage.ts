import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HttpServer } from 'vite';

import { attachTables } from '../attach-tables.ts';
import { openTableSnapshots } from './open-table-snapshots.ts';
import type { TableSnapshotStore } from './table-snapshot-store.ts';

export function attachTournamentStorage(server: HttpServer | null, target: string) {
    if (!server) {
        return;
    }
    let pending: Promise<TableSnapshotStore> | undefined;
    async function snapshots() {
        const address = server?.address();
        if (!address || typeof address === 'string') {
            throw new Error('Missing referee address');
        }
        const directory = join(homedir(), '.rallar', 'table', 'referee-' + address.port);
        try {
            pending ??= openTableSnapshots(directory);
            return await pending;
        }
        catch (error) {
            pending = undefined;
            throw error;
        }
    }
    attachTables(server, target, snapshots);
    server.on('close', () => {
        void pending?.then((store) => store.close()).catch(() => console.warn('Could not close tournament storage.'));
    });
}
