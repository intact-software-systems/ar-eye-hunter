import type { Sql } from 'postgres';
import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ClientStateServiceDependencies } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { GroupStateMembershipCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-membership-cache.ts';

import { createStateWriteServiceRuntime } from '../../../../../apps/api-v1/scripts/perf/create-state-write-service-runtime.ts';

const built = vi.hoisted(() => ({ clientStateDependencies: [] as ClientStateServiceDependencies[] }));

vi.mock('@shared-server/rallar-system/client-state/client-state-service.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared-server/rallar-system/client-state/client-state-service.ts')>();
    return {
        ...actual,
        createClientStateService: (dependencies: ClientStateServiceDependencies) => {
            built.clientStateDependencies.push(dependencies);
            return actual.createClientStateService(dependencies);
        }
    };
});

/** Construction must not query: every capability the API-v1 client adapter requires refuses. */
function createRefusingSql(): Sql {
    const refuse = () => {
        throw new Error('The state-write runtime queried while it was being built.');
    };
    return Object.assign(refuse, {
        begin: refuse,
        notify: refuse,
        listen: refuse,
        end: refuse,
        unsafe: refuse
    }) as unknown as Sql;
}

describe('state-write service runtime', () => {
    it('reads client audiences through the version-probed membership cache, as API-v1 does', () => {
        createStateWriteServiceRuntime({
            sql: createRefusingSql(),
            serviceId: 'state-write-membership-cache',
            context: { sql: createEmptySqlMetrics(), timingEvents: [], attemptReleases: [] },
            timing: () => undefined
        });

        expect(built.clientStateDependencies).toHaveLength(1);
        expect(built.clientStateDependencies[0]!.groupMemberships).toBeInstanceOf(GroupStateMembershipCache);
    });
});

function createEmptySqlMetrics() {
    return {
        statements: 0,
        rowsRead: 0,
        serializedResultBytes: 0,
        readMs: 0,
        writeMs: 0,
        outboxSqlMs: 0,
        transactionDurationMs: 0
    };
}
