import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { WsQueueBoxServerLiveResend } from '@shared/services/ws-queue-box-server/live-resend/ws-queue-box-server-live-resend.ts';

import { isGroupSnapshotSessionLive } from '../../presence/snapshot-presence.ts';
import { computeAdmittedRallarServerWsMessage } from './decode-rallar-server-ws-ingress.ts';
import type { RallarServerWsPublishResult, RallarServerWsRoomAudience } from './rallar-server-ws-router-contracts.ts';

/** One resend as the router publishes it on the live-only fan-out: to these recipients, in this audience. */
export interface RallarServerWsLiveCopy {
    readonly message: ALMessage;
    readonly source: WsQueueBoxServerLiveResend.DueResend['source'];
    readonly audience: RallarServerWsRoomAudience;
    readonly recipientPeerIds: readonly string[];
}

export interface RepublishRallarServerWsLiveCopyInput {
    readonly resend: WsQueueBoxServerLiveResend.DueResend;
    /**
     * The resend's authorization, the topic's own validation and authorization included, its sender judged as the member
     * the first hand-on admitted when one is named: the room's current audience cut to the admitted one, or nothing when
     * it is refused. No handler or proxy rule runs.
     */
    readonly readAudience: (
        message: ALMessage,
        source: WsQueueBoxServerLiveResend.DueResend['source'],
        resendSenderPrincipalId: string | undefined
    ) => Promise<RallarServerWsRoomAudience | undefined>;
    readonly publish: (copy: RallarServerWsLiveCopy) => Promise<RallarServerWsPublishResult>;
    readonly nowEpochMs: number;
}

/**
 * Sends a stored room message again, clamped to its deadline as the first hand-on clamps it, to the owed recipients
 * that are still in the room and live now. A refused authorization writes nothing to anybody: no NACK to the origin,
 * which was told `admitted`, and no copy.
 */
export async function republishRallarServerWsLiveCopy(input: RepublishRallarServerWsLiveCopyInput): Promise<void> {
    const { resend, nowEpochMs } = input;
    const message = computeAdmittedRallarServerWsMessage(resend.message, resend.deadlineAtMs);
    const audience = await input.readAudience(message, resend.source, resend.senderPrincipalId);
    if (audience === undefined) {
        return;
    }
    const recipientPeerIds = toLiveOwedPeerIds(audience, resend.recipientPeerIds, nowEpochMs);
    if (recipientPeerIds.length > 0) {
        await input.publish({ message, source: resend.source, audience, recipientPeerIds });
    }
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
