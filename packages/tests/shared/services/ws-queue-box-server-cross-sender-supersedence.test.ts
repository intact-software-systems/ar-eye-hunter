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
// Ruled 2026-11-30, "Own streams only (Recommended)", and 2026-12-02, "At the store row key (Recommended)" and "Key it
// by sender (Recommended)": the server's inbound store keys each latest-wins row and each replacement row by the
// sender its origin check proved, so B's values start a stream of their own and never reach A's.
const A_STREAM_KEY = 'pose:session-1';
const ROOM_MEMBERS = ['session-1', 'session-2', 'session-3'];
const NAMESPACE = 'ws-server-ingress';

interface CrossSenderRun {
    readonly fixture: ServerIngressFixture;
    readonly memberB: SimulatedWebSocket;
    readonly recipientC: SimulatedWebSocket;
    readonly answers: Readonly<Record<string, ALInboundMessageRuntime.Acceptance | undefined>>;
}

interface StreamValue {
    readonly senderId: string;
    readonly msgId: string;
    readonly ts: number;
    readonly replacesMsgId?: string;
}

describe('a WS client naming another member\'s latest-wins key at the server', () => {
    // B's value is stamped a minute ahead (a fast clock or a chosen stamp; the server bounds neither), so on a row
    // shared by key it would compare newer than A's a-2.
    it('keeps each sender\'s stream to itself: B\'s value does not supersede A\'s, and each keeps its own latest', async () => {
        const nowMs = Date.now();
        const run = await runStreamValues([
            { senderId: 'session-1', msgId: 'a-1', ts: nowMs },
            { senderId: 'session-2', msgId: 'b-1', ts: nowMs + 60_000 },
            { senderId: 'session-1', msgId: 'a-2', ts: nowMs + 1_000 },
            { senderId: 'session-1', msgId: 'a-3', ts: nowMs + 120_000 }
        ]);

        expect(run.answers).toEqual({
            'a-1': { kind: 'admitted' },
            'b-1': { kind: 'admitted' },
            'a-2': { kind: 'admitted' },
            'a-3': { kind: 'admitted' }
        });
        expect(run.fixture.delivered.map((message) => message.id.msgId)).toEqual(['a-1', 'b-1', 'a-2', 'a-3']);
        await expect.poll(() => readStreamFrames(run.recipientC)).toEqual(['a-1', 'b-1', 'a-2', 'a-3']);
        await expect.poll(() => readStreamFrames(run.memberB)).toEqual(['a-1', 'a-2', 'a-3']);
        await expect.poll(() => readStreamFrames(run.fixture.socket)).toEqual(['b-1']);
        expect(await readLatestRows(run.fixture)).toEqual([
            { key: `${NAMESPACE}:supersedence:latest:session-1:${A_STREAM_KEY}`, latestMsgId: 'a-3' },
            { key: `${NAMESPACE}:supersedence:latest:session-2:${A_STREAM_KEY}`, latestMsgId: 'b-1' }
        ]);
        expect(await readReplacedBy(run.fixture, 'session-1', 'a-1')).toBe('a-2');
        expect(await readReplacedBy(run.fixture, 'session-1', 'a-2')).toBe('a-3');
        expect(await readReplacedBy(run.fixture, 'session-2', 'b-1')).toBeUndefined();
    });

    it('still drops a sender\'s own older value behind its latest', async () => {
        const nowMs = Date.now();
        const run = await runStreamValues([
            { senderId: 'session-1', msgId: 'a-2', ts: nowMs + 1_000 },
            { senderId: 'session-1', msgId: 'a-1', ts: nowMs }
        ]);

        expect(run.answers).toEqual({
            'a-2': { kind: 'admitted' },
            'a-1': { kind: 'not-admitted', reason: 'Message superseded by a-2', dropReasonCode: 'superseded' }
        });
        await expect.poll(() => readStreamFrames(run.recipientC)).toEqual(['a-2']);
    });

    // B names the id of A's next value in `replacesMsgId` (an id B predicts or has seen). The replacement row it writes
    // is keyed by B, so it marks only a message of B's replaced, and A's a-2 is admitted.
    it('does not let B\'s replacesMsgId mark A\'s message replaced', async () => {
        const nowMs = Date.now();
        const run = await runStreamValues([
            { senderId: 'session-1', msgId: 'a-1', ts: nowMs },
            { senderId: 'session-2', msgId: 'b-1', ts: nowMs, replacesMsgId: 'a-2' },
            { senderId: 'session-1', msgId: 'a-2', ts: nowMs + 1_000 }
        ]);

        expect(run.answers['a-2']).toEqual({ kind: 'admitted' });
        await expect.poll(() => readStreamFrames(run.recipientC)).toEqual(['a-1', 'b-1', 'a-2']);
        expect(await readReplacedBy(run.fixture, 'session-1', 'a-2')).toBeUndefined();
        expect(await readReplacedBy(run.fixture, 'session-2', 'a-2')).toBe('b-1');
    });
});

/** Sends each value from its sender's connection in turn and waits until the server has settled its work. */
async function runStreamValues(values: readonly StreamValue[]): Promise<CrossSenderRun> {
    const fixture = await createServerIngressFixture();
    const memberB = await attachMember(fixture, 'session-2');
    const recipientC = await attachMember(fixture, 'session-3');
    fixture.service.authorizeInboundMessagesWith({
        sendNacks: false,
        authorize: async () => ({ authorized: true, roomAudience: { recipientPeerIds: ROOM_MEMBERS, snapshotVersion: 1 } })
    });
    const answers: Record<string, ALInboundMessageRuntime.Acceptance | undefined> = {};
    for (const value of values) {
        answers[value.msgId] = (await fixture.service.acceptIncomingMessage(createStreamValue(value), value.senderId)).right;
        await settleQueueEngine(fixture.engine);
    }
    return { fixture, memberB, recipientC, answers };
}

async function attachMember(fixture: ServerIngressFixture, peerId: string): Promise<SimulatedWebSocket> {
    const socket = new SimulatedWebSocket(`ws://${peerId}`);
    await socket.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: peerId, socket }));
    return socket;
}

function createStreamValue(value: StreamValue): ALMessage {
    const room = createRoomMessage();
    const opts = value.replacesMsgId === undefined
        ? { supersedenceKey: A_STREAM_KEY }
        : { supersedenceKey: A_STREAM_KEY, replacesMsgId: value.replacesMsgId };
    return {
        ...room,
        id: { ...room.id, senderId: value.senderId, msgId: value.msgId, ts: value.ts },
        route: { ...room.route, topicId: 'room.pose', resourceId: value.msgId },
        qos: { supersedence: { algo: 'latest-wins', opts } }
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
    return rows
        .map((row) => ({ key: row.key, latestMsgId: row.value.latestMsgId }))
        .sort((left, right) => left.key.localeCompare(right.key));
}

async function readReplacedBy(fixture: ServerIngressFixture, senderId: string, msgId: string): Promise<string | undefined> {
    const row = await fixture.backend.read(
        `${fixture.admissionStore.namespace}:supersedence:replacement:${senderId}:${msgId}`,
        (value) => decodeALAdmissionSupersedenceValue(value, 'replacement')
    );
    return row?.byMsgId;
}
