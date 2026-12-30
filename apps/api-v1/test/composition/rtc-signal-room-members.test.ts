import { expect, onTestFinished, spyOn, test } from 'bun:test';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { SessionOwnershipProofSocket } from '@shared-test/black-box-runner/cluster-proofs/session-ownership/session-ownership-proof-socket.mts';
import { SessionOwnershipMessageBatch } from '@shared-test/black-box-runner/cluster-proofs/session-ownership/session-ownership-message-batch.mts';
import { waitForOutcome } from '@shared-test/black-box-runner/cluster-proofs/session-ownership/wait-for-outcome.mts';
import {
    ApiV1RtcTopologyProofApi,
    type ProofPrincipal,
    type ProofSession
} from '@shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { GroupMember, GroupRef } from '@shared/api/group-types.ts';

import { createNativeSessionTestFixture, type NativeSessionTestFixture } from '../db/native-session-test-fixture.ts';
import { canonicalAuditStamp } from '../db/pglite-state-mutation-test-runtime.ts';

const SCOPE = { applicationId: 'rallar-server', workspaceId: 'default' };
const ROOM: GroupRef = { ...SCOPE, groupId: 'signal-room' };
const PROOF_ROOM = { proofId: 'rtc-signal-room-members', ...ROOM };
/** How long a signal the server does deliver may take. */
const DELIVERY_TIMEOUT_MS = 20_000;
/** How long the server may still go by the room it read before a departure (D1278). */
const ROOM_MEMORY_MS = 1_000;
const TEST_TIMEOUT_MS = 120_000;

interface RoomClient {
    readonly session: ProofSession;
    readonly socket: SessionOwnershipProofSocket;
}

/** Three sessions live in one room, each of a member of its own: its owner, one that departs and one that stays. */
interface RoomScene {
    readonly owner: RoomClient;
    readonly departing: RoomClient;
    readonly staying: RoomClient;
}

const proofApi = new ApiV1RtcTopologyProofApi({
    alice: { username: 'alice', password: 'unused' },
    bob: { username: 'bob', password: 'unused' },
    admin: { username: 'admin', password: 'unused' }
});

test.each(['left', 'removed', 'banned'] as const)(
    'the composed API delivers a signal between the members the store held a second ago or later, after one was stored as %s',
    async (status) => {
        const fixture = await createNativeSessionTestFixture();
        const sockets: SessionOwnershipProofSocket[] = [];
        let primaryFailure: Error | undefined;
        try {
            const { owner, departing, staying } = await openRoomScene(fixture, sockets);
            // The process has read the room, and a kept copy of it shows all three.
            await expectDelivered(sendSignal(owner, departing), departing);
            await expectDelivered(sendSignal(departing, owner), owner);

            await storeDeparture(fixture, departing.session.clientId, status);
            await waitOutRoomMemory();
            const toDeparted = sendSignal(owner, departing);
            const fromDeparted = sendSignal(departing, owner);
            // The room's signals wait for one read together and are judged in turn: after these two, the ones above were.
            for (let round = 0; round < 2; round += 1) {
                await expectDelivered(sendSignal(owner, staying), staying);
                await expectDelivered(sendSignal(staying, owner), owner);
            }

            expect({
                departingOpen: departing.socket.open,
                toDeparted: toDeparted.isWholeOn(departing.socket),
                fromDeparted: fromDeparted.isWholeOn(owner.socket)
            }).toEqual({ departingOpen: true, toDeparted: false, fromDeparted: false });
        }
        catch (error) {
            primaryFailure = error instanceof Error ? error : new Error(String(error));
            throw primaryFailure;
        }
        finally {
            await fixture.stop(sockets.map(closeSocket), primaryFailure);
        }
    },
    TEST_TIMEOUT_MS
);

/** The second counts elapsed time: it ends on time also when the machine's clock of the day is set back meanwhile. */
async function waitOutRoomMemory(): Promise<void> {
    const readTimeOfDay = Date.now;
    const setBack = spyOn(Date, 'now').mockImplementation(() => readTimeOfDay() - 5 * ROOM_MEMORY_MS);
    onTestFinished(() => setBack.mockRestore());
    await Bun.sleep(ROOM_MEMORY_MS);
}

/** Stores the member's departure as another API process does: it is in the store, and this process is told nothing. */
async function storeDeparture(
    fixture: NativeSessionTestFixture,
    principalId: string,
    status: 'left' | 'removed' | 'banned'
): Promise<void> {
    const repository = new GroupStateRepository(
        new PSqlRuntimeStateRepository(fixture.databaseLifecycle.database),
        new InMemoryGroupStateEventStore()
    );
    const snapshot = await repository.readSnapshot(ROOM);
    const member = snapshot?.members.find((candidate) => candidate.principalId === principalId);
    if (snapshot === undefined || member?.status !== 'active') {
        throw new Error(`${principalId} is an active member of the room before it departs.`);
    }
    const stamp = canonicalAuditStamp(Date.now());
    const departedByStatus: Record<typeof status, GroupMember> = {
        left: { ...member, status: 'left', left: stamp },
        removed: { ...member, status: 'removed', removed: stamp },
        banned: { ...member, status: 'banned', banned: stamp }
    };
    await repository.putMember(departedByStatus[status]);
    await repository.putGroup({ ...snapshot.group, activeMemberCount: snapshot.group.activeMemberCount - 1 });
}

async function openRoomScene(
    fixture: NativeSessionTestFixture,
    sockets: SessionOwnershipProofSocket[]
): Promise<RoomScene> {
    const baseUrl = await fixture.start();
    const owner = await issueSession(fixture, baseUrl, 'alice');
    const departing = await issueSession(fixture, baseUrl, 'bob');
    const staying = await issueSession(fixture, baseUrl, 'admin');
    await proofApi.createGroup({ ...PROOF_ROOM, owner });
    for (const actor of [owner, departing, staying]) {
        await proofApi.activateMember({ ...PROOF_ROOM, actor, memberClientId: actor.clientId });
        await proofApi.connectPresence({ ...PROOF_ROOM, actor });
    }
    const openClient = async (session: ProofSession): Promise<RoomClient> => {
        const socket = await SessionOwnershipProofSocket.connect({ api: proofApi, session, scope: SCOPE, process: 'A' });
        sockets.push(socket);
        expect(await socket.settleOpen()).toBe('open');
        return { session, socket };
    };
    return {
        owner: await openClient(owner),
        departing: await openClient(departing),
        staying: await openClient(staying)
    };
}

async function issueSession(
    fixture: NativeSessionTestFixture,
    baseUrl: string,
    principal: ProofPrincipal
): Promise<ProofSession> {
    const issued = await fixture.runtime.appAuthInboxService.issueSession({
        requestId: `rtc-signal-room-members-${principal}`,
        traceId: `trace-rtc-signal-room-members-${principal}`,
        clientId: principal,
        username: principal,
        authority: { kind: 'static-client', clientId: principal, normalizedUsername: principal },
        ttlMs: fixture.sessionTtlMs
    });
    if (!issued.right) {
        throw new Error(`The API issues no session for ${principal}.`);
    }
    return {
        label: principal,
        principal,
        apiBaseUrl: baseUrl,
        wsBaseUrl: baseUrl.replace(/^http/u, 'ws'),
        clientId: issued.right.clientId,
        sessionId: issued.right.sessionId,
        accessToken: issued.right.accessToken
    };
}

/** One signal over the sender's socket, naming the room. */
function sendSignal(sender: RoomClient, recipient: RoomClient): SessionOwnershipMessageBatch {
    return SessionOwnershipMessageBatch.send({
        phase: 'settled',
        kinds: ['signal'],
        sender: sender.socket,
        senderSessionId: sender.session.sessionId,
        recipientSessionId: recipient.session.sessionId,
        room: ROOM
    });
}

async function expectDelivered(signal: SessionOwnershipMessageBatch, recipient: RoomClient): Promise<void> {
    expect(await waitForOutcome(() => signal.isWholeOn(recipient.socket), DELIVERY_TIMEOUT_MS)).toBe(true);
}

async function closeSocket(socket: SessionOwnershipProofSocket): Promise<void> {
    socket.close();
    await waitForOutcome(() => socket.readyState === WebSocket.CLOSED, DELIVERY_TIMEOUT_MS);
}
