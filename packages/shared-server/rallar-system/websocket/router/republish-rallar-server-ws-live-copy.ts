import { isRoomScopedALMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { WsQueueBoxServerLiveResendRepublication } from '@shared/services/ws-queue-box-server/live-resend/compute-ws-queue-box-server-live-resend-tick.ts';
import type { WsQueueBoxServerLiveResend } from '@shared/services/ws-queue-box-server/live-resend/ws-queue-box-server-live-resend.ts';

import { isGroupSnapshotSessionLive } from '../../presence/snapshot-presence.ts';
import { computeAdmittedRallarServerWsMessage } from './decode-rallar-server-ws-ingress.ts';
import type { RallarServerWsPublication } from './publish-rallar-server-ws-message.ts';
import { toRallarServerWsClientDeliveryPeerIds } from './rallar-server-ws-publication-audience.ts';
import type { RallarServerWsRoomAudience } from './rallar-server-ws-router-contracts.ts';

/**
 * One resend as the router publishes it on the live-only fan-out: to these recipients, in this audience. A send that
 * names no room has neither, and is published as it first was, nothing narrowed.
 */
export type RallarServerWsLiveCopy =
    | {
        readonly message: ALMessage;
        readonly source: WsQueueBoxServerLiveResend.DueResend['source'];
        readonly audience: RallarServerWsRoomAudience;
        readonly recipientPeerIds: readonly string[];
    }
    | {
        readonly message: ALMessage;
        readonly source: WsQueueBoxServerLiveResend.DueResend['source'];
        readonly audience: undefined;
        readonly recipientPeerIds: undefined;
    };

/** A resend's authorization: refused, or authorized with the room's audience now, none for a send that names no room. */
export type RallarServerWsLiveCopyAuthorization =
    | { readonly authorized: false; }
    | { readonly authorized: true; readonly audience: RallarServerWsRoomAudience | undefined; };

export interface RepublishRallarServerWsLiveCopyInput {
    readonly resend: WsQueueBoxServerLiveResend.DueResend;
    /**
     * The resend's authorization, the topic's own validation and authorization included, its sender judged as the member
     * the first hand-on admitted when one is named: the room's current audience cut to the admitted one, no audience for
     * a send that names no room, or a refusal. No handler or proxy rule runs.
     */
    readonly readAudience: (
        message: ALMessage,
        source: WsQueueBoxServerLiveResend.DueResend['source'],
        resendSenderPrincipalId: string | undefined
    ) => Promise<RallarServerWsLiveCopyAuthorization>;
    readonly publish: (copy: RallarServerWsLiveCopy) => Promise<RallarServerWsPublication>;
    readonly nowEpochMs: number;
}

/**
 * Sends a stored message again, clamped to its deadline as the first hand-on clamps it, and answers what it did. A room
 * message goes to the owed recipients that are still in the room and live now, and the answer counts them; a send that
 * names no room is published as it first was, to 0 named recipients. A refused authorization writes nothing to anybody:
 * no NACK to the origin, which was told `admitted`, and no copy.
 */
export async function republishRallarServerWsLiveCopy(
    input: RepublishRallarServerWsLiveCopyInput
): Promise<WsQueueBoxServerLiveResendRepublication> {
    const { resend } = input;
    const message = computeAdmittedRallarServerWsMessage(resend.message, resend.deadlineAtMs);
    const authorization = await input.readAudience(message, resend.source, resend.senderPrincipalId);
    if (!authorization.authorized) {
        return { outcome: 'refused' };
    }
    const copy = toOwedLiveCopy({ message, resend, audience: authorization.audience, nowEpochMs: input.nowEpochMs });
    if (copy === undefined) {
        return { outcome: 'owed-to-nobody' };
    }
    const publication = await input.publish(copy);
    return publication.noticeTransportFailed
        ? { outcome: 'transport-failed' }
        : { outcome: 'published', recipientCount: copy.recipientPeerIds?.length ?? 0 };
}

interface ToOwedLiveCopyInput {
    readonly message: ALMessage;
    readonly resend: WsQueueBoxServerLiveResend.DueResend;
    readonly audience: RallarServerWsRoomAudience | undefined;
    readonly nowEpochMs: number;
}

/**
 * The copy owed, or nothing. A message that names no room goes out as its first publication did, to its addressees as
 * they are now; a room message's audience must still hold an owed recipient other than its sender, live now.
 */
function toOwedLiveCopy(
    { message, resend, audience, nowEpochMs }: ToOwedLiveCopyInput
): RallarServerWsLiveCopy | undefined {
    if (!isRoomScopedALMessage(message)) {
        return { message, source: resend.source, audience: undefined, recipientPeerIds: undefined };
    }
    if (audience === undefined || resend.recipientPeerIds === undefined) {
        return undefined;
    }
    const owedPeerIds = toRallarServerWsClientDeliveryPeerIds(message, resend.recipientPeerIds);
    const recipientPeerIds = toLiveOwedPeerIds(audience, owedPeerIds, nowEpochMs);
    return recipientPeerIds.length > 0 ? { message, source: resend.source, audience, recipientPeerIds } : undefined;
}

/** A recipient that left the room since admission, or whose presence ended, is owed nothing more. */
function toLiveOwedPeerIds(
    audience: RallarServerWsRoomAudience,
    owedPeerIds: readonly string[],
    nowEpochMs: number
): readonly string[] {
    const livePeerIds = new Set(
        audience.sessions.filter((session) => isGroupSnapshotSessionLive(session, nowEpochMs)).map(({ sessionId }) =>
            sessionId
        )
    );
    return owedPeerIds.filter((peerId) => livePeerIds.has(peerId));
}
