import { expect, test } from 'bun:test';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import { ROOM_MOVE_LIST_HOST_TOPIC } from '@shared/api/room-move-lists/room-move-list-host-topic.ts';

import {
    createFastMessage,
    FAST_ROOM
} from '../../../../packages/tests/shared-server/rallar-system/communication/fast-message-fixture.ts';
import { seedDeadLinkRoom } from '../../../../packages/tests/shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { decodeSentALMessage } from '../../../../packages/tests/shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { connectTestSession, type ConnectedTestSession } from '../composition/connect-test-session.ts';
import { createPGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';
import { recordPGliteStatements } from '../db/record-p-glite-statements.ts';
import { waitUntil } from '../wait-for.ts';

test('a hosted move list’s frame passes the server without one database statement that names it', async () => {
    const server = await createPGliteTracedRallarServer();
    const connected: ConnectedTestSession[] = [];
    const recorded = recordPGliteStatements(server.sql.raw);
    try {
        await seedDeadLinkRoom({
            groups: new GroupStateRepository(new PSqlRuntimeStateRepository(server.sql), new InMemoryGroupStateEventStore()),
            groupRef: FAST_ROOM,
            players: ['sender', 'receiver'].map((sessionId) => ({ principalId: sessionId, sessionId })),
            nowEpochMs: Date.now()
        });
        const { runtime } = server.rallar;
        connected.push(await connectTestSession(runtime, 'sender'), await connectTestSession(runtime, 'receiver'));
        const [sender, receiver] = connected;
        const message = createFastMessage('frame', { topicId: ROOM_MOVE_LIST_HOST_TOPIC, toPeerId: 'receiver' });

        void sender.socket.receive(toALWireText(message));
        await waitUntil('the frame to arrive', () => receiver.socket.sent.some((frame) => decodeSentALMessage(frame).id.msgId === message.id.msgId));

        expect(runtime.fastMessages.getCounts()).toMatchObject({ accepted: 1, written: 1 });
        const naming = recorded.statements().filter(({ params }) => JSON.stringify(params).includes(message.id.msgId));
        expect(naming).toEqual([]);
    }
    finally {
        recorded.restore();
        connected.forEach(({ forget }) => forget());
        await server.stop();
    }
});
