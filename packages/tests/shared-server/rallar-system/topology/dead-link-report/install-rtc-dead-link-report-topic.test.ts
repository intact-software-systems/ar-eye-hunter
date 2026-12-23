import { describe, expect, it, onTestFinished } from 'vitest';

import { installRtcDeadLinkReportTopic } from '@shared-server/rallar-system/topology/dead-link-report/install-rtc-dead-link-report-topic.ts';
import type { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';
import {
    AppTopics,
    ConnectionContext,
    createDefaultWsQueueBoxServerService,
    InMemoryQueueBox,
    JsonWebSocketServer,
    newALEventRoute,
    newALUntargetedMessage
} from '@shared/mod.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { RtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';

import { SimulatedWebSocket } from '../../../../shared/native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { toReportId } from './rtc-dead-link-report-test-fixtures.ts';

const REPORT: RtcDeadLinkReportRequest = {
    groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' },
    reporterSessionId: 'session-a',
    reportedSessionId: 'session-b',
    reportId: toReportId(1)
};

describe('the dead-link topic of a page\'s WebSocket', () => {
    it('queues the report with the session and the trace of its message', async () => {
        const topic = await openTopic();

        await topic.send(REPORT);

        await expect.poll(() => topic.queued).toEqual([
            { request: REPORT, alSenderId: 'session-a', traceId: 'trace-dead-link' }
        ]);
    });

    it.each([
        ['an unknown field', { ...REPORT, atEpochMs: 1 }],
        ['no id', { ...REPORT, reportId: undefined }],
        ['an id too short to be drawn at random', { ...REPORT, reportId: 'r'.repeat(19) }],
        ['an id longer than any request id', { ...REPORT, reportId: 'r'.repeat(129) }],
        ['an id with a character no request id has', { ...REPORT, reportId: `${toReportId(1)}:1` }],
        ['a room without its application', { ...REPORT, groupRef: { groupId: 'room-1' } }],
        ['no reported session', { ...REPORT, reportedSessionId: '' }],
        ['a reported session longer than any session id', { ...REPORT, reportedSessionId: 's'.repeat(129) }]
    ])('queues nothing for a report with %s', async (_name, resource) => {
        const topic = await openTopic();

        await topic.send(resource);
        await topic.send(REPORT);

        await expect.poll(() => topic.queued.map((report) => report.request)).toEqual([REPORT]);
    });
});

async function openTopic() {
    const queued: RtcDeadLinkReportInboxService.EnqueueInput[] = [];
    const server = new JsonWebSocketServer();
    const socket = new SimulatedWebSocket('ws://dead-link-topic-test');
    await socket.open();
    attachTestWebSocket(server, new ConnectionContext({ id: 'session-a', socket }));
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket: server,
        readAuthenticatedConnectionScope: (connection) =>
            server.connections.get(connection.id) === connection
                ? { scope: { applicationId: 'app-1', workspaceId: 'workspace-1' }, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        name: 'server-1'
    });
    onTestFinished(() => service.dispose());
    installRtcDeadLinkReportTopic(service, {
        enqueue: async (input) => {
            queued.push(input);
            return toResourceEntry('APP_INBOX', { commandId: 'dead-link-1' });
        }
    });
    return {
        queued,
        send: async (resource: object) => {
            await socket.receive(JSON.stringify(newALUntargetedMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'session-a',
                route: newALEventRoute(AppTopics.rtcDeadLink, 'room-1', crypto.randomUUID()),
                typeId: AppTopics.rtcDeadLink,
                resource,
                options: { traceId: 'trace-dead-link' }
            })));
        }
    };
}
