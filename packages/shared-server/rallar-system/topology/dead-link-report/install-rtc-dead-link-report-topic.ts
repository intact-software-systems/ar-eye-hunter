import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { decodeRtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import type { RtcDeadLinkReportInboxService } from './rtc-dead-link-report-inbox-service.ts';

/** Fire and forget, as an RTT measurement is: the page gets no answer, and AppInbox keeps the result. */
export function installRtcDeadLinkReportTopic(
    wsService: Pick<WsQueueBoxServerService, 'onInboxMessageDo'>,
    reports: Pick<RtcDeadLinkReportInboxService, 'enqueue'>
): void {
    wsService.onInboxMessageDo(AppTopics.rtcDeadLink, {
        onMessage: async (message: ALMessage) => {
            if (message.route.topicId !== AppTopics.rtcDeadLink) {
                return;
            }
            await reports.enqueue({
                request: decodeRtcDeadLinkReportRequest(JSON.parse(message.payload.resource)),
                alSenderId: message.id.senderId,
                traceId: message.id.traceId
            });
        }
    });
}
