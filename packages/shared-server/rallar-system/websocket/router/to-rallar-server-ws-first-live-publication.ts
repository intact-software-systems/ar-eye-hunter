import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { WsQueueBoxServerFirstLivePublicationDto } from '@shared/services/ws-queue-box-server/live-resend/compute-ws-queue-box-server-live-resend-entry.ts';

import type {
    RallarServerWsPublishResult,
    RallarServerWsRouterOptions,
    RallarServerWsTopicAccess
} from './rallar-server-ws-router-contracts.ts';

/** A routed message's default fan-out as the router published it, and what it published it over. */
export interface ToRallarServerWsFirstLivePublicationInput {
    readonly result: RallarServerWsPublishResult;
    readonly source: ALInboundMessageRuntime.Source | undefined;
    /** The principal the room authorizer admitted the sender as; undefined when it names none. */
    readonly senderPrincipalId: string | undefined;
    readonly topic: RallarServerWsTopicAccess;
    readonly livePublication: RallarServerWsRouterOptions['livePublication'];
}

/**
 * The first publication the live resend may schedule: one on the live-only fan-out of a topic open to all room members
 * (D2), over a live publication. Nothing for any other path: an outbox topic repairs itself, a granted or server topic
 * is a stated limit, and with no live publication nothing is resent yet. The resend itself decides the message's own
 * conditions.
 */
export function toRallarServerWsFirstLivePublication(
    input: ToRallarServerWsFirstLivePublicationInput
): WsQueueBoxServerFirstLivePublicationDto | undefined {
    const { result, source, senderPrincipalId, topic, livePublication } = input;
    return result.fanout === 'live-only' && topic.participation === 'members' && livePublication !== undefined
        ? { message: result.message, source, senderPrincipalId }
        : undefined;
}
