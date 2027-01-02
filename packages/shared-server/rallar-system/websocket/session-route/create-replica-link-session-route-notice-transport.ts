import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';

import { MAX_LIVE_WS_NOTICE_BYTES } from '../../queue-pubsub/live-ws-notice.ts';
import type { ReplicaLinkReceivedNotice } from '../../replica-link/replica-link-frame.ts';
import type { ReplicaLinkService } from '../../replica-link/replica-link-service.ts';
import type { SessionRouteHandover } from './session-route-handover.ts';
import {
    decodeSessionRouteNotice,
    type SessionRouteNotice,
    type SessionRouteWireNotice
} from './session-route-notice.ts';

/**
 * Carries the session route's notices over the links to the other processes (D1420). It waits for nothing: a link that
 * cannot take a notice now drops it, and the link service counts that.
 */
export function createReplicaLinkSessionRouteNoticeTransport(
    links: Pick<ReplicaLinkService, 'sendNotice' | 'onNoticeDo'>
): SessionRouteHandover.NoticeTransport {
    return {
        publish: (notice) => {
            links.sendNotice(notice);
            return Promise.resolve();
        },
        subscribe: (channel, onNotice) => {
            links.onNoticeDo((received) => {
                const notice = readLinkedNotice(received, channel);
                if (notice !== undefined) {
                    onNotice(notice);
                }
            });
            return Promise.resolve();
        }
    };
}

/**
 * A notice on the expected channel, within the bound a NOTIFY has, that its sender may publish. The links carry other
 * notices too, larger ones, so what this is not is passed over before it is measured.
 */
function readLinkedNotice(
    { peerStreamId, notice }: ReplicaLinkReceivedNotice,
    channel: string
): SessionRouteWireNotice | undefined {
    if (notice.channel !== channel || computeUtf8ByteLength(JSON.stringify(notice)) >= MAX_LIVE_WS_NOTICE_BYTES) {
        return undefined;
    }
    const decoded = decodeSessionRouteNotice(notice, channel);
    return decoded !== undefined && isOfProcess(decoded, peerStreamId) ? decoded : undefined;
}

/** A process releases what it held itself, and claims for its own connection, which awaits other processes only. */
function isOfProcess(notice: SessionRouteNotice, streamId: string): boolean {
    return notice.kind === 'session-route-release'
        ? notice.holderId === streamId
        : !notice.awaitedHolderIds.includes(streamId);
}
