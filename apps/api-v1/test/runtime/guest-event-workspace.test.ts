import { test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { proveGuestEventWorkspace, proveOneCoursePerEvening } from '@shared-test/black-box-runner/cluster-proofs/room-events/prove-guest-event-workspace.ts';

import { nightEventPolicy } from '../../../rallar-game-night/night-event-policy.ts';
import { IN_MEMORY_API_STARTUP_TIMEOUT_MS, startInMemoryApiProcess } from './in-memory-api-process.ts';

test('the served API enforces the host workspace and one course per evening', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'guest-event-workspace-'));
    try {
        const envFile = join(directory, '.env');
        const policies = {
            club: { workspaceId: 'league' },
            'rallar-game-night': nightEventPolicy({
                night: 'https://night.example',
                party: 'https://party.example',
                cards: 'https://cards.example',
                table: 'https://table.example'
            })
        };
        writeFileSync(envFile, 'RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON=' + JSON.stringify(policies) + '\n');
        const api = await startInMemoryApiProcess({ envFile });
        try {
            await proveGuestEventWorkspace(api.baseUrl, { applicationId: 'club', workspaceId: 'league' });
            await proveOneCoursePerEvening(api.baseUrl);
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
