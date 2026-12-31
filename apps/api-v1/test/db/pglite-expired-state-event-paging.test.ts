import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { PSqlClientStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import type { StateEventListable } from '@shared-server/rallar-system/state-events/state-event-listing.ts';
import type { StateEventPage } from '@shared/api/state-event-types.ts';

import { TEST_STATE_EVENT_RETENTION_LIMITS as LIMITS } from '../../../../packages/tests/shared-server/rallar-system/state-events/retention/test-state-event-retention-limits.ts';
import { createAuthSession, createClientRouteApp, createClientRouteDeps } from '../client-state/client-state-route-test-runtime.ts';
import { createLiveGroupStateRouteAuthSession, createRejectingGroupStateRouteTestRuntime } from '../group-state/group-state-route-test-runtime.ts';
import { withPGliteSql } from './pglite-auth-test-harness.ts';
import { createClientStateEvent, createGroupStateEvent } from './pglite-state-mutation-test-runtime.ts';

const NOW = 1_800_000_000_000;
const SCOPE_PATH = '/api/state/apps/rallar-test/workspaces/main';
const HISTORY_CUTOFF = NOW - LIMITS.historyMs;
const HEARTBEAT_CUTOFF = NOW - LIMITS.heartbeatMs;

/** Six rows past their kept time, among them heartbeats younger than the history limit, and four that are kept. */
const STORED_EVENTS = [
    { eventId: 'old-history-1', eventType: 'session-connected', occurredAtEpochMs: HISTORY_CUTOFF - 3 },
    { eventId: 'old-history-2', eventType: 'session-disconnected', occurredAtEpochMs: HISTORY_CUTOFF - 2 },
    { eventId: 'old-heartbeat-1', eventType: 'session-heartbeat', occurredAtEpochMs: HISTORY_CUTOFF - 1 },
    { eventId: 'kept-history-1', eventType: 'session-connected', occurredAtEpochMs: HISTORY_CUTOFF },
    { eventId: 'old-heartbeat-2', eventType: 'session-heartbeat', occurredAtEpochMs: HISTORY_CUTOFF + 1 },
    { eventId: 'old-heartbeat-3', eventType: 'session-heartbeat', occurredAtEpochMs: HEARTBEAT_CUTOFF - 2 },
    { eventId: 'old-heartbeat-4', eventType: 'session-heartbeat', occurredAtEpochMs: HEARTBEAT_CUTOFF - 1 },
    { eventId: 'kept-heartbeat-1', eventType: 'session-heartbeat', occurredAtEpochMs: HEARTBEAT_CUTOFF },
    { eventId: 'kept-history-2', eventType: 'session-disconnected', occurredAtEpochMs: HEARTBEAT_CUTOFF + 1 },
    { eventId: 'kept-heartbeat-2', eventType: 'session-heartbeat', occurredAtEpochMs: NOW }
] as const;

async function createGroupPages(sql: PSqlSql): Promise<PagedRoute> {
    const events = new PSqlGroupStateEventRepository(sql);
    for (const [index, event] of STORED_EVENTS.entries()) {
        await events.appendGroupEvent(createGroupStateEvent({ ...event, snapshotVersion: index + 1 }));
    }
    const { app } = createRejectingGroupStateRouteTestRuntime({
        session: createLiveGroupStateRouteAuthSession('alice'),
        nowEpochMs: () => NOW,
        groupService: { listEventPage: (ref, query) => events.listGroupEventPage(ref, query) }
    });
    return { app, path: `${SCOPE_PATH}/groups/room-1/events/page` };
}

async function createClientPages(sql: PSqlSql): Promise<PagedRoute> {
    const events = new PSqlClientStateEventRepository(sql);
    for (const [index, event] of STORED_EVENTS.entries()) {
        await events.appendClientEvent(createClientStateEvent({ ...event, snapshotVersion: index + 1 }));
    }
    const app = createClientRouteApp({
        ...createClientRouteDeps({
            session: createAuthSession('principal-1'),
            clientService: { listEventPage: (ref, query) => events.listClientEventPage(ref, query) }
        }),
        nowEpochMs: () => NOW
    });
    return { app, path: `${SCOPE_PATH}/clients/principal-1/events/page` };
}

interface PagedRoute {
    readonly app: Hono;
    readonly path: string;
}

async function readEveryPage({ app, path }: PagedRoute, filter: string): Promise<readonly string[]> {
    const eventIds: string[] = [];
    let cursor = '';
    for (let request = 0; request <= STORED_EVENTS.length; request += 1) {
        const response = await app.request(`${path}?limit=1${filter}${cursor}`);
        assert.equal(response.status, 200, `request ${request + 1} after ${eventIds.join(', ')}`);
        const page = await response.json() as StateEventPage<StateEventListable>;
        eventIds.push(...page.events.map((event) => event.eventId));
        if (!page.hasMore) {
            return eventIds;
        }
        assert.ok(page.nextCursor);
        cursor = `&afterSnapshotVersion=${page.nextCursor.snapshotVersion}` +
            `&afterOccurredAtEpochMs=${page.nextCursor.occurredAtEpochMs}&afterEventId=${page.nextCursor.eventId}`;
    }
    throw new Error('The pages did not end');
}

for (const [table, createPages] of [['group', createGroupPages], ['client', createClientPages]] as const) {
    test(`paging ${table} events ends without a 410 while rows past their kept time wait for removal`, async () => {
        await withPGliteSql(async (sql) => {
            const pages = await createPages(sql);
            assert.deepEqual(await readEveryPage(pages, ''), [
                'kept-history-1',
                'kept-heartbeat-1',
                'kept-history-2',
                'kept-heartbeat-2'
            ]);
            assert.deepEqual(await readEveryPage(pages, '&eventType=session-heartbeat'), [
                'kept-heartbeat-1',
                'kept-heartbeat-2'
            ]);
            assert.deepEqual(
                await readEveryPage(pages, '&eventType=session-connected&eventType=session-disconnected'),
                ['kept-history-1', 'kept-history-2']
            );
        });
    });
}
