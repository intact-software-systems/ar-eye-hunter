import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BrowserDirectorStatusRuntime } from '@shared-web/browser/director/browser-director-status-runtime.ts';
import type {
    RallarDirectorRelayEnvelope,
    RallarDirectorRelayHandle
} from '@shared-web/browser/director/rallar-director-facade.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { createDefaultTestSession } from '../api-middleware-test-double.ts';
import { createDirectorGroupSnapshot } from '../director-group-snapshot-fixture.ts';
import { settleTurns, type EdgeOrderPage } from '../messages/edge-order/edge-order-page-fixture.ts';
import { createDirectorRelayPage, type DirectorRelayPage } from './director-relay-page-fixture.ts';

const TOPIC_ID = 'app.game.director';
const SYNC_REQUEST_TYPE_ID = 'game.sync-request';
const SNAPSHOT_TYPE_ID = 'game.snapshot';
const DIRECTOR_SESSION_ID = 'director-session';
const SUCCESSOR_SESSION_ID = 'successor-session';
/** Every page here signs in as the same principal, so the appointment names that principal. */
const PRINCIPAL_ID = createDefaultTestSession().clientId;

interface Snapshot {
    readonly revision: number;
}

/**
 * What the director's application holds and was asked: the snapshot it answers with, how often the relay read it, and
 * the requests it saw.
 */
interface DirectorApplication {
    snapshot: Snapshot;
    snapshotReads: number;
    readonly syncRequests: RallarMessagePayload[];
}

interface DirectorRelay {
    readonly page: EdgeOrderPage;
    readonly status: BrowserDirectorStatusRuntime;
    readonly relay: RallarDirectorRelayHandle<never, never, Snapshot>;
    readonly application: DirectorApplication;
}

interface SyncRoom {
    readonly director: DirectorRelay;
    readonly client: RallarDirectorRelayHandle<never, never, Snapshot>;
    readonly clientPage: EdgeOrderPage;
    /** The room snapshots the director's page reads its appointment from; a test may replace the room's. */
    readonly directorSnapshots: GroupSnapshot[];
}

/** A room whose appointment can move from the director to a successor page; the client logs the snapshots it took. */
interface SuccessionRoom extends SyncRoom {
    readonly successor: DirectorRelay;
    readonly successorSnapshots: GroupSnapshot[];
    readonly clientSnapshots: GroupSnapshot[];
    readonly clientSnapshotLog: Snapshot[];
}

/** A room whose appointment names the given director session. */
function createRoomSnapshot(directorSessionId: string, epoch: number): GroupSnapshot {
    return createDirectorGroupSnapshot({
        sessionId: directorSessionId,
        principalId: PRINCIPAL_ID,
        epoch,
        appointedAtEpochMs: Date.now(),
        heartbeatTtlMs: 60_000
    });
}

function createDirectorRelay(page: DirectorRelayPage, snapshot: GroupSnapshot, readsSnapshot: boolean): DirectorRelay {
    const application: DirectorApplication = { snapshot: { revision: 1 }, snapshotReads: 0, syncRequests: [] };
    const readSnapshot = () => {
        application.snapshotReads += 1;
        return application.snapshot;
    };
    const relay = page.runtime.create<never, never, Snapshot>({
        roomRef: snapshot.group,
        topicId: TOPIC_ID,
        intentTypeId: 'game.intent',
        outputTypeId: 'game.output',
        snapshotTypeId: SNAPSHOT_TYPE_ID,
        syncRequestTypeId: SYNC_REQUEST_TYPE_ID,
        heartbeatIntervalMs: 60_000,
        snapshotIntervalMs: false,
        readSnapshot: readsSnapshot ? readSnapshot : undefined,
        onSyncRequest: (message) => {
            application.syncRequests.push(message.data);
        }
    });
    return { page: page.page, status: page.status, relay, application };
}

function createClientRelay(
    page: DirectorRelayPage,
    snapshot: GroupSnapshot,
    snapshotLog: Snapshot[]
): RallarDirectorRelayHandle<never, never, Snapshot> {
    return page.runtime.create<never, never, Snapshot>({
        roomRef: snapshot.group,
        topicId: TOPIC_ID,
        intentTypeId: 'game.intent',
        outputTypeId: 'game.output',
        snapshotTypeId: SNAPSHOT_TYPE_ID,
        syncRequestTypeId: SYNC_REQUEST_TYPE_ID,
        heartbeatIntervalMs: 60_000,
        onSnapshot: (message) => {
            snapshotLog.push(message.data);
        }
    });
}

function createSyncRoom(readsSnapshot = true): SyncRoom {
    const snapshot = createRoomSnapshot(DIRECTOR_SESSION_ID, 1);
    const directorSnapshots = [snapshot];
    const directorPage = createDirectorRelayPage(DIRECTOR_SESSION_ID, directorSnapshots);
    const client = createDirectorRelayPage('client-session', [snapshot]);
    return {
        director: createDirectorRelay(directorPage, snapshot, readsSnapshot),
        client: createClientRelay(client, snapshot, []),
        clientPage: client.page,
        directorSnapshots
    };
}

function createSuccessionRoom(successorReadsSnapshot: boolean): SuccessionRoom {
    const snapshot = createRoomSnapshot(DIRECTOR_SESSION_ID, 1);
    const directorSnapshots = [snapshot];
    const successorSnapshots = [snapshot];
    const clientSnapshots = [snapshot];
    const clientSnapshotLog: Snapshot[] = [];
    const client = createDirectorRelayPage('client-session', clientSnapshots);
    return {
        director: createDirectorRelay(createDirectorRelayPage(DIRECTOR_SESSION_ID, directorSnapshots), snapshot, true),
        successor: createDirectorRelay(
            createDirectorRelayPage(SUCCESSOR_SESSION_ID, successorSnapshots),
            snapshot,
            successorReadsSnapshot
        ),
        client: createClientRelay(client, snapshot, clientSnapshotLog),
        clientPage: client.page,
        directorSnapshots,
        successorSnapshots,
        clientSnapshots,
        clientSnapshotLog
    };
}

/** The room appoints the given session at the given epoch, as each page's cached room snapshot reads it. */
function moveAppointment(snapshotArrays: readonly GroupSnapshot[][], sessionId: string, epoch: number): void {
    for (const snapshots of snapshotArrays) {
        snapshots.splice(0, 1, createRoomSnapshot(sessionId, epoch));
    }
}

/** The client asks for a sync, the room's leader confirms it, and the request reaches the director's page. */
async function deliverSyncRequest(room: SyncRoom, reason: string): Promise<void> {
    await room.director.page.deliver('rtc', await sendClientSyncRequest(room, reason));
}

/** The client asks for a sync and the room's leader confirms it; the request has not reached the director yet. */
async function sendClientSyncRequest(room: SyncRoom, reason: string): Promise<ALMessage> {
    const requesting = room.client.requestSync({ reason });
    await settleTurns();
    const request = room.clientPage.sent.rtc.filter(isSyncRequest).at(-1);
    if (!request) {
        throw new Error('The client sent no sync request.');
    }
    room.clientPage.acknowledge('rtc', request);
    expect((await requesting).status).toBe('sent');
    return request;
}

function isSyncRequest(message: ALMessage): boolean {
    return message.payload.typeId === SYNC_REQUEST_TYPE_ID;
}

/** The snapshots the director's page put on either carrier. */
function readSentSnapshots(page: EdgeOrderPage): Snapshot[] {
    return readSentSnapshotMessages(page).map((message) => toSnapshot(JSON.parse(message.payload.resource)));
}

function readSentSnapshotMessages(page: EdgeOrderPage): ALMessage[] {
    return [...page.sent.rtc, ...page.sent.ws].filter((message) => message.payload.typeId === SNAPSHOT_TYPE_ID);
}

/** A sent snapshot's resource is the relay envelope this page's own relay stamped. */
function toSnapshot(envelope: RallarDirectorRelayEnvelope<Snapshot>): Snapshot {
    return envelope.payload;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the director\'s answer to a burst of sync requests', () => {
    it('answers three sync requests inside 250 ms with one snapshot, 250 ms after the first', async () => {
        const room = createSyncRoom();
        await deliverSyncRequest(room, 'first');
        await vi.advanceTimersByTimeAsync(100);
        await deliverSyncRequest(room, 'second');
        await vi.advanceTimersByTimeAsync(100);
        await deliverSyncRequest(room, 'third');

        await vi.advanceTimersByTimeAsync(49);
        await settleTurns();
        expect(room.director.application.syncRequests).toEqual([
            { reason: 'first' },
            { reason: 'second' },
            { reason: 'third' }
        ]);
        expect(readSentSnapshots(room.director.page)).toEqual([]);

        await vi.advanceTimersByTimeAsync(1);
        await settleTurns();
        expect(readSentSnapshots(room.director.page)).toEqual([{ revision: 1 }]);
    });

    it('reads the snapshot when the window closes, after the last request it answers', async () => {
        const room = createSyncRoom();
        await deliverSyncRequest(room, 'first');
        await deliverSyncRequest(room, 'second');
        room.director.application.snapshot = { revision: 2 };

        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([{ revision: 2 }]);
        expect(room.director.application.snapshotReads).toBe(1);
    });

    it('opens a new window for a request that arrives after the last one closed', async () => {
        const room = createSyncRoom();
        await deliverSyncRequest(room, 'first');
        await vi.advanceTimersByTimeAsync(251);
        await deliverSyncRequest(room, 'second');
        await settleTurns();
        expect(readSentSnapshots(room.director.page)).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(249);
        await settleTurns();
        expect(readSentSnapshots(room.director.page)).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(1);
        await settleTurns();
        expect(readSentSnapshots(room.director.page)).toHaveLength(2);
    });

    it('sends no snapshot and leaves no timer once the relay stopped inside the window', async () => {
        const room = createSyncRoom();
        await deliverSyncRequest(room, 'first');
        room.client.stop();

        room.director.relay.stop();
        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([]);
    });

    it('sends no snapshot and leaves no window timer once the appointment moved to another session inside the window', async () => {
        const room = createSyncRoom();
        const timersBeforeRequest = vi.getTimerCount();
        await deliverSyncRequest(room, 'first');

        room.directorSnapshots.splice(0, 1, createRoomSnapshot(SUCCESSOR_SESSION_ID, 2));
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([]);
        expect(vi.getTimerCount()).toBe(timersBeforeRequest);
    });

    it('joins the window for a request the room delivers to a stale director', async () => {
        const room = createSyncRoom();
        const request = await sendClientSyncRequest(room, 'room');
        vi.setSystemTime(Date.now() + 60_001);
        const timersBeforeRequest = vi.getTimerCount();

        await room.director.page.deliver('rtc', request);
        expect(vi.getTimerCount()).toBe(timersBeforeRequest + 1);
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([{ revision: 1 }]);
    });
});

describe('the director\'s own sync request', () => {
    it('opens a window alone and answers with one snapshot 250 ms later', async () => {
        const room = createSyncRoom();

        expect(await room.director.relay.requestSync({ reason: 'own-page' })).toEqual({ status: 'sent' });
        await vi.advanceTimersByTimeAsync(249);
        await settleTurns();
        expect(readSentSnapshots(room.director.page)).toEqual([]);

        await vi.advanceTimersByTimeAsync(1);
        await settleTurns();
        expect(readSentSnapshots(room.director.page)).toEqual([{ revision: 1 }]);
        expect(room.director.application.syncRequests).toEqual([]);
    });

    it('joins the window of the room\'s requests without putting a request on the wire', async () => {
        const room = createSyncRoom();
        await deliverSyncRequest(room, 'room');

        expect(await room.director.relay.requestSync({ reason: 'own-page' })).toEqual({ status: 'sent' });
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect([...room.director.page.sent.rtc, ...room.director.page.sent.ws].filter(isSyncRequest)).toEqual([]);
        expect(room.director.application.syncRequests).toEqual([{ reason: 'room' }]);
        expect(readSentSnapshots(room.director.page)).toEqual([{ revision: 1 }]);
    });

    it('is refused not-director when the director\'s relay reads no snapshot', async () => {
        const room = createSyncRoom(false);

        expect(await room.director.relay.requestSync({ reason: 'own-page' })).toMatchObject({
            status: 'not-director'
        });
    });

    it('is refused stale-director and opens no window when the director is stale', async () => {
        const room = createSyncRoom();
        const timersBeforeRequest = vi.getTimerCount();
        // setSystemTime fires no timer, so the relay's own heartbeat does not refresh the 60 000 ms TTL.
        vi.setSystemTime(Date.now() + 60_001);

        expect(await room.director.relay.requestSync({ reason: 'own-page' })).toMatchObject({
            status: 'stale-director'
        });
        expect(vi.getTimerCount()).toBe(timersBeforeRequest);
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([]);
        expect([...room.director.page.sent.rtc, ...room.director.page.sent.ws].filter(isSyncRequest)).toEqual([]);
    });
});

describe('a relay whose page becomes the director', () => {
    it('answers the requests its predecessor acknowledged with one snapshot, 250 ms after it read its appointment', async () => {
        const room = createSuccessionRoom(true);
        await deliverSyncRequest(room, 'first');

        moveAppointment([room.directorSnapshots, room.successorSnapshots, room.clientSnapshots], SUCCESSOR_SESSION_ID, 2);
        room.successor.status.emit();
        await vi.advanceTimersByTimeAsync(249);
        await settleTurns();
        expect(readSentSnapshots(room.director.page)).toEqual([]);
        expect(readSentSnapshots(room.successor.page)).toEqual([]);

        await vi.advanceTimersByTimeAsync(1);
        await settleTurns();
        expect(readSentSnapshots(room.successor.page)).toEqual([{ revision: 1 }]);
        expect(readSentSnapshots(room.director.page)).toEqual([]);

        const [snapshot] = readSentSnapshotMessages(room.successor.page);
        await room.clientPage.deliver(room.successor.page.sent.rtc.includes(snapshot) ? 'rtc' : 'ws', snapshot);
        expect(room.clientSnapshotLog).toEqual([{ revision: 1 }]);
    });

    it('opens no window for an appointment that predates the relay', async () => {
        const room = createSyncRoom();
        const timersBeforeEmit = vi.getTimerCount();

        room.director.status.emit();
        room.director.status.emit();
        expect(vi.getTimerCount()).toBe(timersBeforeEmit);
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([]);
    });

    it('opens no window for a status change that names another session', async () => {
        const room = createSuccessionRoom(true);
        const timersBeforeEmit = vi.getTimerCount();

        moveAppointment([room.successorSnapshots], 'third-session', 2);
        room.successor.status.emit();
        expect(vi.getTimerCount()).toBe(timersBeforeEmit);

        moveAppointment([room.successorSnapshots], SUCCESSOR_SESSION_ID, 3);
        room.successor.status.emit();
        expect(vi.getTimerCount()).toBe(timersBeforeEmit + 1);
    });

    it('opens a window for a page appointed again after it resigned, though the new appointment is epoch 1 again', async () => {
        const room = createSyncRoom();
        room.directorSnapshots.splice(0, 1, createDirectorGroupSnapshot());
        room.director.status.emit();
        const timersBeforeAppointment = vi.getTimerCount();

        vi.setSystemTime(Date.now() + 1_000);
        room.directorSnapshots.splice(0, 1, createRoomSnapshot(DIRECTOR_SESSION_ID, 1));
        room.director.status.emit();
        expect(vi.getTimerCount()).toBe(timersBeforeAppointment + 1);
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([{ revision: 1 }]);
    });

    it('opens no window for a heartbeat or a status emit on the appointment the page already directs', async () => {
        const room = createSyncRoom();

        const heartbeat = room.director.relay.sendHeartbeat();
        room.director.status.emit();
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.director.page)).toEqual([]);
        expect((await heartbeat).status).toBe('sent');
    });

    it('opens no window when the new director\'s relay reads no snapshot', async () => {
        const room = createSuccessionRoom(false);
        const timersBeforeEmit = vi.getTimerCount();

        moveAppointment([room.directorSnapshots, room.successorSnapshots, room.clientSnapshots], SUCCESSOR_SESSION_ID, 2);
        room.successor.status.emit();
        expect(vi.getTimerCount()).toBe(timersBeforeEmit);
        await vi.advanceTimersByTimeAsync(250);
        await settleTurns();

        expect(readSentSnapshots(room.successor.page)).toEqual([]);
    });
});
