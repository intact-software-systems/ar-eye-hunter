import type { ALNackRefusedOrigin } from '../../../al-contracts/al-control.ts';
import {
    readALNoneKeptReport,
    toALNoneKeptReportFor,
    type ALNoneKeptReport
} from '../../../al-contracts/none-kept/read-al-none-kept-report.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import type { ConnectionContext } from '../../../websocket/json-web-socket-server.ts';
import type { WsQueueBoxServerConnectionCapacity } from '../capacity/ws-queue-box-server-connection-capacity.ts';
import type { WsQueueBoxServerInboundAuthority } from '../ws-queue-box-server-inbound-authority.ts';
import type { WsQueueBoxServerLiveDelivery } from '../ws-queue-box-server-live-delivery.ts';
import type { WsQueueBoxServerTargetResolution } from '../ws-queue-box-server-target-resolution.ts';

export namespace WsQueueBoxServerNoneKeptReports {
    export interface Dependencies {
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly connectionCapacity: Pick<
            WsQueueBoxServerConnectionCapacity,
            'admitSentNoneKeptReport' | 'admitHeardNoneKeptReport'
        >;
        readonly targetResolution: Pick<WsQueueBoxServerTargetResolution, 'resolveOpenPeerGenerations'>;
        readonly liveDelivery: Pick<WsQueueBoxServerLiveDelivery, 'sendToResolvedPeer'>;
    }
}

/**
 * A receiver's `none-kept` NACK on its way to the origins it names: written to the sockets this server holds, or
 * dropped. It holds no store, no outbox and no inbound runtime, so nothing is written for one, and its sender is answered nothing,
 * or the answer would show whether the origin exists or is connected.
 */
export class WsQueueBoxServerNoneKeptReports {
    readonly #dependencies: WsQueueBoxServerNoneKeptReports.Dependencies;

    constructor(dependencies: WsQueueBoxServerNoneKeptReports.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** Whether the connection may send one now, asked before anything reads the room it names. */
    admit(connection: ConnectionContext): boolean {
        const { clock, connectionCapacity } = this.#dependencies;
        return connectionCapacity.admitSentNoneKeptReport(connection.generationId, clock.nowMs());
    }

    /**
     * Whether it was written to any origin it names. The authority's audience holds those whose values reach the report's
     * sender now; without one no authority read the room. Each gets a report that names it alone, and the others are
     * passed over at no cost to it.
     */
    handOn(authorized: WsQueueBoxServerInboundAuthority.AuthorizedMessage): boolean {
        const { roomAudience } = authorized.authorization;
        const report = roomAudience === undefined ? undefined : readALNoneKeptReport(authorized.message);
        if (roomAudience === undefined || report === undefined) {
            return false;
        }
        const permitted = new Set(roomAudience.recipientPeerIds);
        let isHandedOn = false;
        for (const origin of report.refusedChannel.origins) {
            if (permitted.has(origin.peerId) && this.handOnTo(origin, report, authorized)) {
                isHandedOn = true;
            }
        }
        return isHandedOn;
    }

    /** The origin's own rate comes last before the write, so a report that is not written costs it nothing. */
    private handOnTo(
        origin: ALNackRefusedOrigin,
        report: ALNoneKeptReport,
        { message, proof }: WsQueueBoxServerInboundAuthority.AuthorizedMessage
    ): boolean {
        const { clock, connectionCapacity, liveDelivery, targetResolution } = this.#dependencies;
        const { peerId } = origin;
        const nowMs = clock.nowMs();
        const generations = targetResolution.resolveOpenPeerGenerations(message, peerId);
        return generations.length > 0 &&
            generations.every((generation) => connectionCapacity.admitHeardNoneKeptReport(generation, nowMs)) &&
            liveDelivery.sendToResolvedPeer({
                    peerId,
                    message: toALNoneKeptReportFor({ id: message.id, report, origin }),
                    inboundScope: proof.scope
                }) > 0;
    }
}
