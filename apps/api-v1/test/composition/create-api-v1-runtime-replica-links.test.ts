import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { readFreePort } from '@shared-test/read-free-port.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { AdminOperationsReplicaLinks } from '@shared/api/admin-operations-types.ts';

import {
    admitRoomNamingSignals,
    createRtcSignalingMessage,
    NO_RTC_SIGNAL_COUNTS,
    RTC_SIGNALING_ROOM
} from '../../../../packages/tests/shared-server/rallar-system/communication/rtc-signaling-fixture.ts';
import { seedDeadLinkRoom } from '../../../../packages/tests/shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { decodeSentALMessage } from '../../../../packages/tests/shared/al-contracts/wire-form/decode-sent-al-message.ts';
import type { SimulatedWebSocket } from '../../../../packages/tests/shared/native-websocket-fixture.ts';
import { createApiV1BackgroundTaskLifecycle } from '../../src/composition/api-v1-background-task-lifecycle.ts';
import type { ApiV1Runtime } from '../../src/composition/api-v1-runtime.ts';
import { createApiV1Runtime } from '../../src/composition/create-api-v1-runtime.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { createRuntimeStateExpiryLifecycle } from '../../src/services/runtime-state-expiry-startup.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import { createTestCertificateAuthority } from '../runtime/replica-link-test-certificates.ts';
import { waitFor } from '../wait-for.ts';
import { createApiV1RuntimeTestInput, TEST_TOPOLOGY_DELIVERY, TestNotificationPort } from './api-v1-runtime-test-input.ts';
import { connectTestSession } from './connect-test-session.ts';

/** Three hosts on one machine: every 127.0.0.x is the loopback, and each has a certificate that names it alone. */
const HOSTS = ['127.0.0.1', '127.0.0.2', '127.0.0.3'] as const;

const EARLIER_ID = '00000000-0000-4000-8000-00000000000a';
const LATER_ID = '00000000-0000-4000-8000-00000000000b';

const authority = createTestCertificateAuthority();
afterAll(() => authority.remove());

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

interface ComposedProcess {
    readonly streamId: string;
    readonly address: string;
    readonly runtime: ApiV1Runtime;
    stop(): Promise<void>;
}

async function createDatabase(): Promise<PGliteSql> {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    stops.push(() => lifecycle.close());
    return lifecycle.database;
}

/** Stores the room the fixture's signals name, with a live member for each session. */
async function storeSignalRoom(database: PGliteSql, ...sessionIds: readonly [string, string]): Promise<void> {
    await seedDeadLinkRoom({
        groups: new GroupStateRepository(new PSqlRuntimeStateRepository(database), new InMemoryGroupStateEventStore()),
        groupRef: RTC_SIGNALING_ROOM,
        players: sessionIds.map((sessionId) => ({ principalId: sessionId, sessionId })),
        nowEpochMs: Date.now()
    });
}

interface ComposeOptions {
    readonly port?: number;
    readonly streamId?: string;
    readonly topologyDelivery?: typeof TEST_TOPOLOGY_DELIVERY;
}

/** The real runtime of one API process with its links configured, as a process on `host` would compose it. */
function compose(
    database: PGliteSql,
    host: string,
    { port = readFreePort(), streamId, topologyDelivery }: ComposeOptions = {}
): ComposedProcess {
    const backgroundTasks = createApiV1BackgroundTaskLifecycle({ runtimeStateExpiry: createRuntimeStateExpiryLifecycle() });
    const address = `wss://${host}:${port}`;
    const defaults = createApiV1RuntimeTestInput(database, backgroundTasks, new TestNotificationPort());
    const input = {
        ...defaults,
        publisherStreamId: streamId ?? defaults.publisherStreamId,
        topologyDelivery: topologyDelivery ?? defaults.topologyDelivery,
        replicaLink: { listenHostname: host, listenPort: port, advertisedAddress: address, tls: authority.issue([host]) }
    };
    const runtime = createApiV1Runtime(input);
    admitRoomNamingSignals(runtime.wsQBoxServerService);
    let stopped: Promise<void> | undefined;
    const stop = () =>
        stopped ??= (async () => {
            await runtime.wsQBoxServerService.dispose();
            await backgroundTasks.stop();
        })();
    stops.push(stop);
    return { streamId: input.publisherStreamId, address, runtime, stop };
}

async function connect(process: ComposedProcess, sessionId: string): Promise<SimulatedWebSocket> {
    const { socket, forget } = await connectTestSession(process.runtime, sessionId);
    stops.push(forget);
    return socket;
}

const linksOf = (process: ComposedProcess): AdminOperationsReplicaLinks['links'] => process.runtime.readReplicaLinks().links;

async function readLinkAddresses(database: PGliteSql): Promise<Record<string, string | null>> {
    const rows = await database<{ stream_id: string; link_address: string | null; }[]>`
        select stream_id::text as stream_id, link_address from rtc_topology_delivery_stream
    `;
    return Object.fromEntries(rows.map((row) => [row.stream_id, row.link_address]));
}

describe('three API processes composed with replica links, on three hosts and one database', () => {
    test('publish their addresses, link up with each other, and say why a link is down when one stops', async () => {
        const database = await createDatabase();
        const fleet = HOSTS.map((host) => compose(database, host));
        await Promise.all(fleet.map((process) => process.runtime.readiness));

        expect(await readLinkAddresses(database)).toEqual(
            Object.fromEntries(fleet.map((process) => [process.streamId, process.address]))
        );
        await waitFor(
            'every process to list its two links up',
            () => Promise.resolve(fleet.every((process) => linksOf(process).filter((link) => link.status === 'up').length === 2) ? true : undefined)
        );
        for (const process of fleet) {
            expect(process.runtime.readReplicaLinks().mode).toBe('mutual-tls');
            expect(linksOf(process).map((link) => link.peerStreamId).sort()).toEqual(
                fleet.filter((other) => other !== process).map((other) => other.streamId).sort()
            );
        }

        const [first, second, third] = fleet;
        await third!.stop();
        const downOf = (process: ComposedProcess) => linksOf(process).find((link) => link.peerStreamId === third!.streamId && link.status === 'down');
        const downs = await waitFor(
            'the two others to list the stopped process down',
            () => Promise.resolve(downOf(first!) !== undefined && downOf(second!) !== undefined ? [downOf(first!)!, downOf(second!)!] : undefined)
        );
        expect(downs.every((down) => down.reason === 'closed-by-peer' || down.reason === 'connect-failed')).toBe(true);
    });
});

describe('two API processes composed with replica links, a client connected to each', () => {
    test('carry an RTC signal from one client to the other, and each says what became of it', async () => {
        const database = await createDatabase();
        await storeSignalRoom(database, 'sender', 'receiver');
        const [first, second] = [compose(database, '127.0.0.1'), compose(database, '127.0.0.2')];
        await Promise.all([first.runtime.readiness, second.runtime.readiness]);
        await waitFor(
            'both processes to list their link up',
            () => Promise.resolve([first, second].every((process) => linksOf(process)[0]?.status === 'up') ? true : undefined)
        );
        const sender = await connect(first, 'sender');
        const receiver = await connect(second, 'receiver');
        const signal = createRtcSignalingMessage('offer-1');

        await sender.receive(toALWireText(signal));

        await waitFor('the signal to reach the client of the second process', () => Promise.resolve(receiver.sent[0]));
        expect(receiver.sent.map(decodeSentALMessage)).toEqual([signal]);
        expect(first.runtime.readRtcSignalCounts()).toEqual({ ...NO_RTC_SIGNAL_COUNTS, accepted: 1, forwarded: 1 });
        expect(second.runtime.readRtcSignalCounts()).toEqual({ ...NO_RTC_SIGNAL_COUNTS, received: 1, written: 1 });
    });
});

describe('a session that moves between two API processes composed with replica links, which hear no NOTIFY of each other', () => {
    test('has its older socket closed, and the claim is answered', async () => {
        const database = await createDatabase();
        const [first, second] = [compose(database, '127.0.0.1'), compose(database, '127.0.0.2')];
        await Promise.all([first.runtime.readiness, second.runtime.readiness]);
        const older = await connect(first, 'moving');

        second.runtime.sessionRoutes.publishClaim({
            kind: 'session-route-claim',
            sessionId: 'moving',
            // Newer than any number `connectTestSession` gives a socket.
            generationVersion: Number.MAX_SAFE_INTEGER,
            isOpen: true,
            awaitedHolderIds: [first.streamId]
        });

        await waitFor('the older socket to be closed', () => Promise.resolve(older.closedWith));
        expect(older.closedWith).toEqual({ code: 1000, reason: 'connection-replaced' });
        const nothingDropped = { sent: 1, dropped: { 'link-down': 0, 'link-full': 0 } };
        expect([first, second].map((process) => process.runtime.readReplicaLinks().notices)).toEqual([nothingDropped, nothingDropped]);
    });
});

describe('an API process composed with replica links beside one that has run for a while', () => {
    test.each(
        [
            ['dials the other', LATER_ID, EARLIER_ID],
            ['is dialed by the other', EARLIER_ID, LATER_ID]
        ] as const
    )('is ready only once a signal gets through both ways, when it %s', async (_name, firstId, secondId) => {
        const database = await createDatabase();
        await storeSignalRoom(database, 'one', 'two');
        const first = compose(database, '127.0.0.1', { streamId: firstId });
        await first.runtime.readiness;
        // Past the first read of the peers and into the wait before the next: the worst moment to join.
        await Bun.sleep(100);
        const second = compose(database, '127.0.0.2', { streamId: secondId });
        const one = await connect(first, 'one');
        await second.runtime.readiness;
        const two = await connect(second, 'two');

        await one.receive(JSON.stringify(createRtcSignalingMessage('offer-1', { senderId: 'one', toId: 'two' })));
        await two.receive(JSON.stringify(createRtcSignalingMessage('offer-2', { senderId: 'two', toId: 'one' })));
        await waitFor('both signals', () => Promise.resolve(one.sent.length + two.sent.length === 2 ? true : undefined));

        // Nothing sends a dropped signal again, so what each process counted when its own was accepted decides it.
        for (const process of [first, second]) {
            expect(process.runtime.readRtcSignalCounts()).toMatchObject({ accepted: 1, forwarded: 1, dropped: NO_RTC_SIGNAL_COUNTS.dropped });
        }
    });
});

describe('an API process that lost its lease', () => {
    test('writes no RTC signal to a recipient connected to it, and says why', async () => {
        const database = await createDatabase();
        await storeSignalRoom(database, 'sender', 'receiver');
        const topologyDelivery = { ...TEST_TOPOLOGY_DELIVERY, heartbeatIntervalMs: 100 };
        const process = compose(database, '127.0.0.1', { topologyDelivery });
        await process.runtime.readiness;
        const [sender, receiver] = [await connect(process, 'sender'), await connect(process, 'receiver')];
        const inTime = createRtcSignalingMessage('in-time');
        await sender.receive(toALWireText(inTime));
        await waitFor('the signal sent in time', () => Promise.resolve(receiver.sent[0]));
        expect(receiver.sent.map(decodeSentALMessage)).toEqual([inTime]);
        await database`delete from rtc_topology_delivery_stream`;
        await expect(process.runtime.healthFailure).rejects.toThrow('lost its lease');

        await sender.receive(JSON.stringify(createRtcSignalingMessage('too-late')));
        await waitFor(
            'the late signal to be dropped',
            () => Promise.resolve(process.runtime.readRtcSignalCounts().dropped['lease-not-valid'] === 1 ? true : undefined)
        );

        expect(receiver.sent.map(decodeSentALMessage)).toEqual([inTime]);
        expect(process.runtime.readRtcSignalCounts().dropped).toEqual({ ...NO_RTC_SIGNAL_COUNTS.dropped, 'lease-not-valid': 1 });
    });
});

describe('an API process composed with replica links whose listener cannot listen', () => {
    test('is not ready, says why, and publishes no address: it writes no lease row', async () => {
        const database = await createDatabase();
        const port = readFreePort();
        const taken = Bun.listen({ hostname: '127.0.0.1', port, socket: { data: () => undefined } });
        stops.push(() => taken.stop(true));

        const process = compose(database, '127.0.0.1', { port });

        await expect(process.runtime.readiness).rejects.toThrow(`The replica link listener could not listen on 127.0.0.1:${port}: `);
        expect(await readLinkAddresses(database)).toEqual({});
    });
});

describe('an API process composed with replica links whose registration fails', () => {
    test('reads no peer and dials none: a process with no lease row of its own holds no link', async () => {
        const database = await createDatabase();
        const [first, other] = [compose(database, '127.0.0.1'), compose(database, '127.0.0.3')];
        await Promise.all([first.runtime.readiness, other.runtime.readiness]);
        await waitFor('the two registered processes to link up', () => Promise.resolve(linksOf(first).some((link) => link.status === 'up') ? true : undefined));

        // A second process that claims the first one's stream id: its registration insert meets the row and throws.
        const unregistered = compose(database, '127.0.0.2', { streamId: first.streamId });
        await expect(unregistered.runtime.readiness).rejects.toThrow();
        // Longer than a peer read and a dial take: unregistered, it must have asked for neither.
        await Bun.sleep(500);

        expect(linksOf(unregistered)).toEqual([]);
        expect(linksOf(other).map((link) => link.peerStreamId)).toEqual([first.streamId]);
    });
});
