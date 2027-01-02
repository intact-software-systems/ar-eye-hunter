import { expect, test } from 'bun:test';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';

import {
    createFastMessage,
    createLiveValue,
    FAST_ROOM
} from '../../../../packages/tests/shared-server/rallar-system/communication/fast-message-fixture.ts';
import {
    seedDeadLinkRoom,
    writeRoomPresence
} from '../../../../packages/tests/shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { decodeSentALMessage } from '../../../../packages/tests/shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { createPGliteTracedRallarServer, type PGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';
import { recordPGliteStatements } from '../db/record-p-glite-statements.ts';
import { waitUntil } from '../wait-for.ts';
import { connectTestSession, type ConnectedTestSession } from './connect-test-session.ts';

const FAST_TOPIC = { topicId: 'app.game.jump', fanout: 'live-only', allowsFast: true };

test('the composed API passes a live value on directly on a topic nobody configured, and no statement names it', async () => {
    const server = await createPGliteTracedRallarServer();
    const recorded = recordPGliteStatements(server.sql.raw);
    const connected: ConnectedTestSession[] = [];
    try {
        await seedFastRoom(server);
        connected.push(
            await connectTestSession(server.rallar.runtime, 'sender'),
            await connectTestSession(server.rallar.runtime, 'receiver')
        );
        const [sender, receiver] = connected;
        const value = createLiveValue('1');

        void sender.socket.receive(toALWireText(value));
        await waitUntil('the live value to arrive', () => receivedIdsOf(receiver).includes(value.id.msgId));

        expect(server.rallar.runtime.fastMessages.getCounts()).toMatchObject({ accepted: 1, written: 1 });
        expect(JSON.stringify(recorded.statements())).not.toContain(value.id.msgId);
    }
    finally {
        connected.forEach(({ forget }) => forget());
        recorded.restore();
        await server.stop();
    }
});

test('the composed API passes a live value on to the one player it lists, who came back after the room was read', async () => {
    const server = await createPGliteTracedRallarServer();
    const { runtime } = server.rallar;
    const connected: ConnectedTestSession[] = [];
    try {
        const groups = await seedFastRoom(server, ['sender', 'receiver', 'x']);
        const { current } = await groups.readPresenceSummaryEntries(FAST_ROOM);
        await writeRoomPresence(groups, FAST_ROOM, (sessions) => sessions.filter(({ sessionId }) => sessionId !== 'x'));
        for (const sessionId of ['sender', 'receiver', 'x']) {
            connected.push(await connectTestSession(runtime, sessionId));
        }
        const [sender, receiver, x] = connected;
        const toRoom = createLiveValue('1');
        void sender.socket.receive(toALWireText(toRoom));
        await waitUntil('the value for the room to arrive', () => receivedIdsOf(receiver).includes(toRoom.id.msgId));
        await writeRoomPresence(groups, FAST_ROOM, () => current!.value.activeSessions);

        const toX: ALMessage = {
            ...createLiveValue('2'),
            targets: { mode: 'broadcast', scope: 'room', groupRef: FAST_ROOM, recipientPeerIds: ['x'] }
        };
        void sender.socket.receive(toALWireText(toX));
        await waitUntil(
            'the value for x to be delivered or dropped',
            () => runtime.fastMessages.getCounts().accepted === 2 && runtime.fastMessages.getCounts().waiting.messages === 0
        );

        expect(receivedIdsOf(x).filter((msgId) => [toRoom.id.msgId, toX.id.msgId].includes(msgId))).toEqual([toX.id.msgId]);
        expect(receivedIdsOf(receiver)).not.toContain(toX.id.msgId);
    }
    finally {
        connected.forEach(({ forget }) => forget());
        await server.stop();
    }
});

test('the composed API publishes a topic configured to allow fast messages, and delivers one to the other member', async () => {
    const server = await createPGliteTracedRallarServer(
        readApiV1ConfigurationEnvironment({ RALLAR_ROOM_SCOPED_WS_TOPICS_JSON: JSON.stringify([FAST_TOPIC]) }).environmentSource
    );
    const { runtime } = server.rallar;
    const connected: ConnectedTestSession[] = [];
    try {
        await seedFastRoom(server);
        connected.push(await connectTestSession(runtime, 'sender'), await connectTestSession(runtime, 'receiver'));
        const [sender, receiver] = connected;
        const message = createFastMessage('jump', { topicId: FAST_TOPIC.topicId });

        void sender.socket.receive(toALWireText(message));
        await waitUntil('the fast message to arrive', () => receivedIdsOf(receiver).includes(message.id.msgId));

        const { wsTopicPolicy } = await (await server.app.request('/api/config')).json();
        expect(wsTopicPolicy.topics).toContainEqual({ ...FAST_TOPIC, participation: 'members', scope: 'room' });
        expect(server.rallar.runtime.fastMessages.getCounts()).toMatchObject({ accepted: 1, written: 1 });
    }
    finally {
        connected.forEach(({ forget }) => forget());
        await server.stop();
    }
});

const receivedIdsOf = ({ socket }: ConnectedTestSession): readonly string[] => socket.sent.map((frame) => decodeSentALMessage(frame).id.msgId);

async function seedFastRoom(
    { sql }: PGliteTracedRallarServer,
    sessionIds: readonly string[] = ['sender', 'receiver']
): Promise<GroupStateRepository> {
    const groups = new GroupStateRepository(new PSqlRuntimeStateRepository(sql), new InMemoryGroupStateEventStore());
    await seedDeadLinkRoom({
        groups,
        groupRef: FAST_ROOM,
        players: sessionIds.map((sessionId) => ({ principalId: sessionId, sessionId })),
        nowEpochMs: Date.now()
    });
    return groups;
}
