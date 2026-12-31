import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';

import { ApiV1RtcTopologyProofApi, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { runManagedClusterProof, type ManagedClusterProof } from '../run-managed-cluster-proof.mts';

const HOUR_MS = 60 * 60 * 1_000;
/** The shortest kept time the API starts with: an hour of receipts and the day's margin. */
const KEPT_MS = 25 * HOUR_MS;
const PAGE_SIZE = 1_000;
const SEEDED_EVENT_COUNT = PAGE_SIZE + 500;
const TWO_COMMANDS_TIMEOUT_MS = 200_000;

interface RetentionResult {
    readonly table: 'client' | 'group';
    readonly observedAtEpochMs: number;
    readonly expiredEventCount: number;
}

interface ProofRoom {
    readonly proofId: string;
    readonly applicationId: string;
    readonly workspaceId: string;
    readonly groupId: string;
    readonly owner: ProofSession;
}

/** Three processes with every worker on, one short kept time, and rows written as if they were a day older. */
async function proveStateEventRetention(
    { plans, databaseUrl }: ManagedClusterProof.ScenarioInput
): Promise<void> {
    const [primary] = plans;
    assert.ok(primary);
    const api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    const owner = await api.login({
        principal: 'alice',
        label: 'alice',
        apiBaseUrl: primary.baseUrl,
        wsBaseUrl: primary.baseUrl.replace(/^http/, 'ws')
    });
    const room: ProofRoom = {
        proofId: 'state-event-retention',
        applicationId: 'state-event-retention',
        workspaceId: 'proof',
        groupId: 'room',
        owner
    };
    await api.createGroup(room);
    const sql = postgres(databaseUrl, { max: 1 });
    try {
        const youngEventIds = await readUnseededRoomEventIds(sql);
        const seededCursorEpochMs = await seedExpiredEvents(sql);
        const results = await waitForEmptiedTables(sql);
        assertOneBoundedPageAMinute(results);

        const keptEventIds = await readUnseededRoomEventIds(sql);
        assert.ok(youngEventIds.length > 0);
        assert.deepEqual(youngEventIds.filter((eventId) => !keptEventIds.includes(eventId)), []);
        await api.createGroup(room);
        for (const plan of plans) {
            assert.equal(await readEventPageStatus(plan.baseUrl, room, seededCursorEpochMs), 410);
            assert.equal(await readEventPageStatus(plan.baseUrl, room, Date.now()), 200);
        }
        console.log(JSON.stringify({ proof: 'state-event-retention', processes: plans.length, results }));
    }
    finally {
        await sql.end();
    }
}

async function seedExpiredEvents(sql: postgres.Sql): Promise<number> {
    const occurredAtEpochMs = Date.now() - KEPT_MS - HOUR_MS;
    await sql`
        insert into group_state_events
        select application_id, workspace_key, group_id, 'expired-' || n, 'session-heartbeat', snapshot_version,
               ${occurredAtEpochMs}, event_json
        from group_state_events, generate_series(1, ${SEEDED_EVENT_COUNT}::int) n
        where event_type = 'group-created'`;
    await sql`
        insert into client_state_events
        select 'state-event-retention', 'proof', 'player', 'expired-' || n, 'session-connected', 1,
               ${occurredAtEpochMs}, null, null, '{}'
        from generate_series(1, ${SEEDED_EVENT_COUNT}::int) n`;
    return occurredAtEpochMs;
}

async function readUnseededRoomEventIds(sql: postgres.Sql): Promise<readonly string[]> {
    const rows = await sql<{ event_id: string; }[]>`
        select event_id from group_state_events where event_id not like 'expired-%'`;
    return rows.map((row) => row.event_id);
}

async function waitForEmptiedTables(sql: postgres.Sql): Promise<readonly RetentionResult[]> {
    const deadlineEpochMs = Date.now() + TWO_COMMANDS_TIMEOUT_MS;
    while (Date.now() < deadlineEpochMs) {
        const [left] = await sql<{ count: number; }[]>`
            select (select count(*) from group_state_events where event_id like 'expired-%')::int +
                   (select count(*) from client_state_events where event_id like 'expired-%')::int as count`;
        if (left?.count === 0) {
            const rows = await sql<{ resource: string; }[]>`
                select ris_resource as resource from resource_inbox_results where ris_topic_id = 'STATE_EVENT_RETENTION'`;
            return rows.map((row) => JSON.parse(row.resource) as RetentionResult);
        }
        await delay(1_000);
    }
    throw new Error('Expired events were still stored when the proof timed out');
}

/** Three processes name each minute's command, so a second one kept by the inbox would show as a second result. */
function assertOneBoundedPageAMinute(results: readonly RetentionResult[]): void {
    for (const table of ['group', 'client'] as const) {
        const pages = results.filter((result) => result.table === table && result.expiredEventCount > 0);
        assert.deepEqual(
            pages.toSorted((left, right) => left.observedAtEpochMs - right.observedAtEpochMs)
                .map((result) => result.expiredEventCount),
            [PAGE_SIZE, SEEDED_EVENT_COUNT - PAGE_SIZE],
            table
        );
    }
    const identities = results.map((result) => `${result.table}:${result.observedAtEpochMs}`);
    assert.equal(new Set(identities).size, identities.length);
}

async function readEventPageStatus(baseUrl: string, room: ProofRoom, occurredAtEpochMs: number): Promise<number> {
    const path =
        `/api/state/apps/${room.applicationId}/workspaces/${room.workspaceId}/groups/${room.groupId}/events/page`;
    const response = await fetch(
        `${baseUrl}${path}?afterSnapshotVersion=1&afterOccurredAtEpochMs=${occurredAtEpochMs}&afterEventId=expired-1`,
        { headers: { Authorization: `Bearer ${room.owner.accessToken}`, 'x-client-id': room.owner.clientId } }
    );
    await response.body?.cancel();
    return response.status;
}

await runManagedClusterProof({
    applicationNamePrefix: 'state-event-retention',
    queueWorkers: 'every-process',
    environmentOverrides: {
        RALLAR_APP_INBOX_FINISHED_RETENTION_MS: String(HOUR_MS),
        RALLAR_STATE_EVENT_HISTORY_RETENTION_MS: String(KEPT_MS),
        RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS: String(KEPT_MS)
    },
    runScenario: proveStateEventRetention
});
