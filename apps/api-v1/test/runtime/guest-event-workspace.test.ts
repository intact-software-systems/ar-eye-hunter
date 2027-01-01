import { test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { proveGuestEventWorkspace } from '@shared-test/black-box-runner/cluster-proofs/room-events/prove-guest-event-workspace.ts';

import { IN_MEMORY_API_STARTUP_TIMEOUT_MS, startInMemoryApiProcess } from './in-memory-api-process.ts';

test('the served API admits guest hosts within the configured workspace and court sizes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'guest-event-workspace-'));
    try {
        const envFile = join(directory, '.env');
        const race = {
            activity: 'race',
            destination: { applicationId: 'party', workspaceId: 'default' },
            minimumCapacity: 2,
            capacity: 6,
            requireFullCourt: true,
            protocol: 'race.v1',
            authority: 'party',
            namespace: 'party',
            storeName: 'race',
            launchUrl: 'https://party.test/race',
            returnUrl: 'https://night.test/'
        };
        const club = { workspaceId: 'league', courtActivities: ['race'], courtDestinations: [race] };
        writeFileSync(envFile, 'RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON=' + JSON.stringify({ club }) + '\n');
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
