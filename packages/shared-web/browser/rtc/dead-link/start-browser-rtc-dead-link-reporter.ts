import { newALRoute, type ALMessage, type newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import { toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
import { toCanonicalGroupRef } from '@shared/api/group-types.ts';
import type { RtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';

import { readSocketClockSample } from '../../connection/server-clock/read-socket-clock-sample.ts';
import { DEAD_LINK_REPORT_TTL_MS } from './compute-dead-link-watch.ts';
import { RtcDeadLinkReporter } from './rtc-dead-link-reporter.ts';

export interface StartBrowserRtcDeadLinkReporterInput
    extends Pick<RtcDeadLinkReporter.Input, 'connections' | 'ledger' | 'newReportId' | 'nowMonotonicMs' | 'timers'> {
    readonly session: Pick<AuthSession, 'guestRoom' | 'sessionId'>;
    readonly webSocketQueueBox: Pick<WsQueueBoxClientService, 'sendLive' | 'socket'>;
    /** The peer that the server names itself by when it tells its time. */
    readonly serverPeerId: string;
    readonly createMessage: typeof newALUntargetedMessage;
    /** The server's time now; throws while the page cannot tell it. */
    readonly creationNowEpochMs: () => number;
    /** Ends the reports: it aborts before a page that leaves closes its own lanes. */
    readonly signal: AbortSignal | undefined;
}

/** Starts the reports of a page's dead RTC links. A guest has none: the server refuses its reports. */
export function startBrowserRtcDeadLinkReporter(
    input: StartBrowserRtcDeadLinkReporterInput
): RtcDeadLinkReporter | undefined {
    if (input.session.guestRoom !== undefined) {
        return undefined;
    }
    const reporter = new RtcDeadLinkReporter({
        connections: input.connections,
        ledger: input.ledger,
        socket: input.webSocketQueueBox.socket,
        awaitServerAnswer: () => awaitServerAnswer(input),
        sendReport: (report) => sendDeadLinkReport(input, report),
        newReportId: input.newReportId,
        nowMonotonicMs: input.nowMonotonicMs,
        timers: input.timers
    });
    reporter.start();
    input.signal?.addEventListener('abort', () => reporter.stop(), { once: true });
    return reporter;
}

/** Its time is the one thing the server answers at once. */
async function awaitServerAnswer(input: StartBrowserRtcDeadLinkReporterInput): Promise<void> {
    await readSocketClockSample({
        readSocket: () => input.webSocketQueueBox.socket.ws,
        expectedServerPeerId: input.serverPeerId,
        nowMonotonicMs: input.nowMonotonicMs,
        signal: input.signal ?? new AbortController().signal
    });
}

function sendDeadLinkReport(
    input: StartBrowserRtcDeadLinkReporterInput,
    report: RtcDeadLinkReporter.Report
): 'sent' | 'not-sent' {
    let createdAtEpochMs: number;
    try {
        createdAtEpochMs = input.creationNowEpochMs();
    }
    catch {
        return 'not-sent';
    }
    const message = createDeadLinkReportMessage(input, report, createdAtEpochMs);
    return input.webSocketQueueBox.sendLive(message) === 'sent' ? 'sent' : 'not-sent';
}

function createDeadLinkReportMessage(
    input: StartBrowserRtcDeadLinkReporterInput,
    report: RtcDeadLinkReporter.Report,
    createdAtEpochMs: number
): ALMessage {
    const reporterSessionId = input.session.sessionId;
    return input.createMessage<RtcDeadLinkReportRequest>({
        createdAtEpochMs,
        senderId: reporterSessionId,
        route: newALRoute(AppTopics.rtcDeadLink, toWebRtcGroupKey(report.groupRef), report.reportId),
        typeId: AppTopics.rtcDeadLink,
        // A room's reference in memory can be its whole group; the server takes the exact reference only.
        resource: { ...report, groupRef: toCanonicalGroupRef(report.groupRef), reporterSessionId },
        options: { ttlMs: DEAD_LINK_REPORT_TTL_MS }
    });
}
