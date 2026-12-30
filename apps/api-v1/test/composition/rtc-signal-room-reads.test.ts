import { afterEach, expect, spyOn, test } from 'bun:test';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import {
    admitRoomNamingSignals,
    createRtcSignalingMessage,
    RTC_SIGNALING_ROOM
} from '../../../../packages/tests/shared-server/rallar-system/communication/rtc-signaling-fixture.ts';
import { seedDeadLinkRoom } from '../../../../packages/tests/shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import type { SimulatedWebSocket } from '../../../../packages/tests/shared/native-websocket-fixture.ts';
import type { ApiV1Runtime } from '../../src/composition/api-v1-runtime.ts';
import { createDefaultRallarServer } from '../../src/composition/create-default-rallar-server.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import type { ReadDated } from '../../src/db/dated-database-read.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import { waitFor, waitUntil } from '../wait-for.ts';
import { connectTestSession } from './connect-test-session.ts';

/** How long after its sending the answer of a held read comes: late, and still inside the second. */
const ANSWER_AFTER_MS = 700;
/** After the second of a read that is counted from its sending, and before that of one counted from its answer. */
const SECOND_IS_OVER_MS = 1_100;
/** How long a room is left alone after a failed read of it. */
const FAILED_READ_PAUSE_MS = 250;

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

interface ComposedServer {
    readonly runtime: ApiV1Runtime;
    readonly database: PGliteSql;
    readonly connect: (sessionId: string) => Promise<SimulatedWebSocket>;
}

/** The default server on a database of its own; `toReadDated` stands between it and that database's dated reads. */
async function composeServer(toReadDated: (readDated: ReadDated) => ReadDated, maxConnections = 5): Promise<ComposedServer> {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const { runtime } = await createDefaultRallarServer({
        configuration: decodeApiV1Configuration({
            ...validDecodeApiV1ConfigurationInput(),
            environmentSource: { group: { roomOwnedAppDataBindings: [] }, database: { applicationPool: { maxConnections } } }
        }),
        databaseLifecycle: { ...lifecycle, readDated: toReadDated(lifecycle.readDated) }
    });
    stops.push(async () => {
        await runtime.wsQBoxServerService.dispose();
        await runtime.backgroundTasks.stop();
        await lifecycle.close();
    });
    await runtime.readiness;
    admitRoomNamingSignals(runtime.wsQBoxServerService);
    return {
        runtime,
        database: lifecycle.database,
        connect: async (sessionId) => {
            const { socket, forget } = await connectTestSession(runtime, sessionId);
            stops.push(forget);
            return socket;
        }
    };
}

async function storeLeave(groups: GroupStateRepository, leaving: string): Promise<void> {
    const snapshot = await groups.readSnapshot(RTC_SIGNALING_ROOM);
    const member = snapshot?.members.find(({ principalId }) => principalId === leaving);
    if (snapshot === undefined || member?.status !== 'active') {
        throw new Error(`${leaving} is an active member of the room before it leaves.`);
    }
    await groups.putMember({ ...member, status: 'left', left: member.updated });
    await groups.putGroup({ ...snapshot.group, activeMemberCount: snapshot.group.activeMemberCount - 1 });
}

test('the composed API counts the second of a room from the sending of its read, however late the answer comes', async () => {
    const sentAtMs: number[] = [];
    const { runtime, database, connect } = await composeServer((readDated) => async (read) => {
        const dated = await readDated(read);
        sentAtMs.push(dated.sentAtMs);
        await Bun.sleep(ANSWER_AFTER_MS);
        return dated;
    });
    const groups = new GroupStateRepository(new PSqlRuntimeStateRepository(database), new InMemoryGroupStateEventStore());
    await seedDeadLinkRoom({
        groups,
        groupRef: RTC_SIGNALING_ROOM,
        players: ['sender', 'receiver'].map((sessionId) => ({ principalId: sessionId, sessionId })),
        nowEpochMs: Date.now()
    });
    const [sender, receiver] = [await connect('sender'), await connect('receiver')];

    void sender.receive(JSON.stringify(createRtcSignalingMessage('before-the-leave')));
    await waitFor('the read of the room to be sent', () => Promise.resolve(sentAtMs[0]));
    await storeLeave(groups, 'sender');
    await waitFor('the first signal to arrive', () => Promise.resolve(receiver.sent[0]));
    await Bun.sleep(sentAtMs[0]! + SECOND_IS_OVER_MS - performance.now());
    void sender.receive(JSON.stringify(createRtcSignalingMessage('after-the-leave')));
    await waitUntil('the second signal to end', () => {
        const { accepted, waiting } = runtime.readRtcSignalCounts();
        return accepted === 2 && waiting.messages === 0;
    });

    expect(receiver.sent).toHaveLength(1);
    expect(runtime.readRtcSignalCounts()).toMatchObject({ accepted: 2, written: 1, dropped: { 'not-members': 1 }, lateRoomReads: 0 });
});

test('the composed API reads one room less at once than the pool it is configured with has connections', async () => {
    let started = 0;
    const isOpen = Promise.withResolvers<void>();
    const { runtime, connect } = await composeServer((readDated) => async (read) => {
        started += 1;
        await isOpen.promise;
        return await readDated(read);
    }, 3);
    const sender = await connect('sender');
    const rooms = Array.from({ length: 5 }, (_, index): GroupRef => ({ ...RTC_SIGNALING_ROOM, groupId: `room-${index}` }));

    for (const room of rooms) {
        void sender.receive(JSON.stringify(createRtcSignalingMessage(room.groupId, { room, toId: `member-of-${room.groupId}` })));
    }
    await waitUntil('every signal to wait', () => runtime.readRtcSignalCounts().waiting.messages === rooms.length);
    await Bun.sleep(50);
    expect(started).toBe(2);

    isOpen.resolve();
    await waitUntil('every room to be read', () => runtime.readRtcSignalCounts().dropped['not-members'] === rooms.length);
    expect(started).toBe(rooms.length);
});

test('a signal of the composed API that waits for a room read which fails does not keep a stopping process alive', async () => {
    const reported = spyOn(console, 'error').mockImplementation(() => {});
    const scheduled = spyOn(globalThis, 'setTimeout');
    stops.push(() => reported.mockRestore(), () => scheduled.mockRestore());
    let failures = 0;
    const { connect } = await composeServer(() => async () => {
        failures += 1;
        throw new Error('the database is closed');
    });
    const sender = await connect('sender');
    scheduled.mockClear();

    void sender.receive(JSON.stringify(createRtcSignalingMessage('waiting')));
    await waitUntil('the room to be read again', () => failures > 1);

    const pauses = scheduled.mock.calls.flatMap(([, delayMs], index) =>
        delayMs === FAILED_READ_PAUSE_MS ? [scheduled.mock.results[index]!.value as NodeJS.Timeout] : []
    );
    expect(pauses.length).toBeGreaterThan(0);
    expect(pauses.map((pause) => pause.hasRef())).toEqual(pauses.map(() => false));
});

test('the composed API that stops while signals wait for their rooms reports no failed read', async () => {
    const reported = spyOn(console, 'error').mockImplementation(() => {});
    stops.push(() => reported.mockRestore());
    let started = 0;
    const isClosed = Promise.withResolvers<never>();
    isClosed.promise.catch(() => {});
    const { runtime, connect } = await composeServer(() => () => {
        started += 1;
        return isClosed.promise;
    }, 3);
    const sender = await connect('sender');
    for (const groupId of ['room-1', 'room-2', 'room-3']) {
        void sender.receive(JSON.stringify(createRtcSignalingMessage(groupId, { room: { ...RTC_SIGNALING_ROOM, groupId }, toId: groupId })));
    }
    await waitUntil('the reads to start', () => started === 2);

    // The database is the last background task to stop, so its reads end once every other has.
    await runtime.backgroundTasks.stop();
    isClosed.reject(new Error('the database is closed'));
    await waitUntil('no signal to wait', () => runtime.readRtcSignalCounts().waiting.messages === 0);

    expect(started).toBe(2);
    expect(reported.mock.calls).toEqual([]);
});
