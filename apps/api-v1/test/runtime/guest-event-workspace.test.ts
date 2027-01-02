import { test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { proveGuestEventWorkspace } from '@shared-test/black-box-runner/cluster-proofs/room-events/prove-guest-event-workspace.ts';

import { IN_MEMORY_API_STARTUP_TIMEOUT_MS, startInMemoryApiProcess } from './in-memory-api-process.ts';

test('the served API only admits guest hosts in the configured workspace', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'guest-event-workspace-'));
    try {
        const envFile = join(directory, '.env');
        writeFileSync(envFile, 'RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON={"club":{"workspaceId":"league"}}\n');
        const api = await startInMemoryApiProcess({ envFile });
        try {
            await proveGuestEventWorkspace(api.baseUrl, { applicationId: 'club', workspaceId: 'league' });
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
