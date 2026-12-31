import { test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { nearbyProofEnvironment, proveNearbyRooms } from '@shared-test/black-box-runner/cluster-proofs/room-events/prove-nearby-rooms.ts';

import { IN_MEMORY_API_STARTUP_TIMEOUT_MS, startInMemoryApiProcess } from './in-memory-api-process.ts';

test('guest hosts advertise privately to one network until withdrawal', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nearby-rooms-'));
    try {
        const envFile = join(directory, '.env');
        writeFileSync(
            envFile,
            Object.entries(nearbyProofEnvironment()).map(([name, value]) => name + '=' + value + '\n').join(''),
            { mode: 0o600 }
        );
        const api = await startInMemoryApiProcess({ envFile });
        try {
            await proveNearbyRooms({ host: api.baseUrl, visitor: api.baseUrl, withdrawal: api.baseUrl });
        }
        finally {
            api.child.kill('SIGKILL');
            await api.child.exited;
        }
    }
    finally {
        rmSync(directory, { recursive: true, force: true });
    }
}, IN_MEMORY_API_STARTUP_TIMEOUT_MS);
