import { expect, test } from 'bun:test';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';

import {
    createFastMessage,
    FAST_ROOM
} from '../../../../packages/tests/shared-server/rallar-system/communication/fast-message-fixture.ts';
import { seedDeadLinkRoom } from '../../../../packages/tests/shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-test-fixtures.ts';
import { decodeSentALMessage } from '../../../../packages/tests/shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { createPGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';
import { waitUntil } from '../wait-for.ts';
import { connectTestSession, type ConnectedTestSession } from './connect-test-session.ts';

const FAST_TOPIC = { topicId: 'app.game.jump', fanout: 'live-only', allowsFast: true };

test('the composed API publishes a topic configured to allow fast messages, and delivers one to the other member', async () => {
    const server = await createPGliteTracedRallarServer(
        readApiV1ConfigurationEnvironment({ RALLAR_ROOM_SCOPED_WS_TOPICS_JSON: JSON.stringify([FAST_TOPIC]) }).environmentSource
    );
    const { runtime } = server.rallar;
    const connected: ConnectedTestSession[] = [];
    try {
        await seedDeadLinkRoom({
            groups: new GroupStateRepository(new PSqlRuntimeStateRepository(server.sql), new InMemoryGroupStateEventStore()),
            groupRef: FAST_ROOM,
            players: ['sender', 'receiver'].map((sessionId) => ({ principalId: sessionId, sessionId })),
            nowEpochMs: Date.now()
        });
        connected.push(await connectTestSession(runtime, 'sender'), await connectTestSession(runtime, 'receiver'));
        const [sender, receiver] = connected;
        const message = createFastMessage('jump', { topicId: FAST_TOPIC.topicId });

        void sender.socket.receive(toALWireText(message));
        await waitUntil('the fast message to arrive', () => receiver.socket.sent.some((frame) => decodeSentALMessage(frame).id.msgId === message.id.msgId));

        const { wsTopicPolicy } = await (await server.app.request('/api/config')).json();
        expect(wsTopicPolicy.topics).toContainEqual({ ...FAST_TOPIC, participation: 'members', scope: 'room' });
        expect(server.rallar.runtime.fastMessages.getCounts()).toMatchObject({ accepted: 1, written: 1 });
    }
    finally {
        connected.forEach(({ forget }) => forget());
        await server.stop();
    }
});
