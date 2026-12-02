import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { decodeALAdmissionSupersedenceValue } from '@shared/alm/al-admission-value-validation.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { createRoomMessage, createServerIngressFixture, type ServerIngressFixture } from './ws-queue-box-server-ingress-fixture.ts';
import { settleQueueEngine } from './ws-queue-box-server-receipt-fixture.ts';

// Member A (session-1) publishes a latest-wins stream on its own key; member B (session-2) names that same key.
// The latest-wins row is keyed by the supersedence key alone, in a namespace every WS client of the server shares.
const A_STREAM_KEY = 'pose:session-1';
const ROOM_MEMBERS = ['session-1', 'session-2', 'session-3'];

interface CrossSenderRun {
    readonly fixture: ServerIngressFixture;
    readonly memberB: SimulatedWebSocket;
    readonly recipientC: SimulatedWebSocket;
    readonly answers: Readonly<Record<'a-1' | 'b-1' | 'a-2' | 'a-3', ALInboundMessageRuntime.Acceptance | undefined>>;
}

describe('a WS client naming another member\'s latest-wins key at the server', () => {
    it('supersedes that member\'s stream today: its later value is dropped and the shared row holds the intruder\'s', async () => {
        const run = await runCrossSenderSupersedence();

        expect(run.answers).toEqual({
            'a-1': { kind: 'admitted' },
            'b-1': { kind: 'admitted' },
            'a-2': { kind: 'not-admitted', reason: 'Message superseded by b-1' },
            'a-3': { kind: 'admitted' }
        });
        expect(run.fixture.delivered.map((message) => message.id.msgId)).toEqual(['a-1', 'b-1', 'a-3']);
        expect(readStreamFrames(run.recipientC)).toEqual(['a-1', 'b-1', 'a-3']);
        expect(readStreamFrames(run.memberB)).toEqual(['a-1', 'a-3']);
        expect(readStreamFrames(run.fixture.socket)).toEqual(['b-1']);
        expect(await readLatestRows(run.fixture)).toEqual([{ key: `ws-server-ingress:supersedence:latest:${A_STREAM_KEY}`, latestMsgId: 'a-3' }]);
        expect(await readReplacedBy(run.fixture, 'a-1')).toBe('b-1');
        expect(await readReplacedBy(run.fixture, 'b-1')).toBe('a-3');
    });

    // Ruled 2026-11-30, "Own streams only (Recommended)": "Yes: a later slice keys the latest-wins row by the proven
    // sender and the key, test first, with a pin of today's cross-sender supersedence first."
    it.fails('keeps each sender\'s stream to itself: B\'s value does not supersede A\'s, and each keeps its own latest', async () => {
        const run = await runCrossSenderSupersedence();

        expect(run.answers['a-2']).toEqual({ kind: 'admitted' });
        expect(run.fixture.delivered.map((message) => message.id.msgId)).toEqual(['a-1', 'b-1', 'a-2', 'a-3']);
        expect(readStreamFrames(run.recipientC)).toEqual(['a-1', 'b-1', 'a-2', 'a-3']);
        expect(readStreamFrames(run.memberB)).toEqual(['a-1', 'a-2', 'a-3']);
        expect((await readLatestRows(run.fixture)).map((row) => row.latestMsgId).sort()).toEqual(['a-3', 'b-1']);
        expect(await readReplacedBy(run.fixture, 'a-1')).toBe('a-2');
        expect(await readReplacedBy(run.fixture, 'b-1')).toBeUndefined();
    });
});

/**
 * A sends a-1, B sends b-1 naming A's key, then A sends a-2 and a-3. B's value is stamped a minute ahead (a fast clock
 * or a chosen stamp; the server bounds neither), so it compares newer than a-2 and older than a-3, which A stamps two
 * minutes ahead.
 */
async function runCrossSenderSupersedence(): Promise<CrossSenderRun> {
    const fixture = await createServerIngressFixture();
    const memberB = await attachMember(fixture, 'session-2');
    const recipientC = await attachMember(fixture, 'session-3');
    fixture.service.authorizeInboundMessagesWith({
        sendNacks: false,
        authorize: async () => ({ authorized: true, roomAudience: { recipientPeerIds: ROOM_MEMBERS, snapshotVersion: 1 } })
    });
    const nowMs = Date.now();
    const a1 = await fixture.service.acceptIncomingMessage(createStreamValue('session-1', 'a-1', nowMs), 'session-1');
    await expect.poll(() => readStreamFrames(recipientC)).toEqual(['a-1']);
    const b1 = await fixture.service.acceptIncomingMessage(createStreamValue('session-2', 'b-1', nowMs + 60_000), 'session-2');
    await expect.poll(() => readStreamFrames(recipientC)).toEqual(['a-1', 'b-1']);
    const a2 = await fixture.service.acceptIncomingMessage(createStreamValue('session-1', 'a-2', nowMs + 1_000), 'session-1');
    const a3 = await fixture.service.acceptIncomingMessage(createStreamValue('session-1', 'a-3', nowMs + 120_000), 'session-1');
    await expect.poll(() => readStreamFrames(recipientC).at(-1)).toBe('a-3');
    await settleQueueEngine(fixture.engine);
    return {
        fixture,
        memberB,
        recipientC,
        answers: { 'a-1': a1.right, 'b-1': b1.right, 'a-2': a2.right, 'a-3': a3.right }
    };
}

async function attachMember(fixture: ServerIngressFixture, peerId: string): Promise<SimulatedWebSocket> {
    const socket = new SimulatedWebSocket(`ws://${peerId}`);
    await socket.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: peerId, socket }));
    return socket;
}

function createStreamValue(senderId: string, msgId: string, ts: number): ALMessage {
    const room = createRoomMessage();
    return {
        ...room,
        id: { ...room.id, senderId, msgId, ts },
        route: { ...room.route, topicId: 'room.pose', resourceId: msgId },
        qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: A_STREAM_KEY } } }
    };
}

function readStreamFrames(socket: SimulatedWebSocket): readonly string[] {
    return socket.sent
        .map((frame) => decodePersistedALMessage(frame))
        .filter((message) => message.route.topicId === 'room.pose')
        .map((message) => message.id.msgId);
}

async function readLatestRows(fixture: ServerIngressFixture): Promise<readonly { key: string; latestMsgId: string; }[]> {
    const rows = await fixture.backend.list(
        `${fixture.admissionStore.namespace}:supersedence:latest:`,
        (value) => decodeALAdmissionSupersedenceValue(value, 'latest')
    );
    return rows.map((row) => ({ key: row.key, latestMsgId: row.value.latestMsgId }));
}

async function readReplacedBy(fixture: ServerIngressFixture, msgId: string): Promise<string | undefined> {
    const row = await fixture.backend.read(
        `${fixture.admissionStore.namespace}:supersedence:replacement:${msgId}`,
        (value) => decodeALAdmissionSupersedenceValue(value, 'replacement')
    );
    return row?.byMsgId;
}
