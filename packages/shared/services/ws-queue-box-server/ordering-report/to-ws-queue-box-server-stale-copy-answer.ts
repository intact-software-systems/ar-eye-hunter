import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALQosInputProvider } from '../../../al-contracts/al-policy.ts';
import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import { resolveWsQueueBoxServerReceiptTerms } from '../receipt/resolve-ws-queue-box-server-receipt-terms.ts';
import { toWsQueueBoxServerReceiptAudience } from '../receipt/to-ws-queue-box-server-receipt-audience.ts';
import {
    toWsQueueBoxServerEndedReceipt,
    toWsQueueBoxServerReceiptControlMessage
} from '../receipt/to-ws-queue-box-server-receipt-control.ts';
import { toWsQueueBoxServerReceiptOpening } from '../receipt/to-ws-queue-box-server-receipt-opening.ts';
import type { WsServerRoomAudience } from '../ws-queue-box-server-contracts.ts';
import { toWsQueueBoxServerOrderingReport } from './to-ws-queue-box-server-ordering-report.ts';

export interface ToWsQueueBoxServerStaleCopyAnswerInput {
    /** The WS-leg copy the inbound refused, as its origin sent it. */
    readonly message: ALMessage;
    readonly originPeerId: string;
    readonly roomAudience: WsServerRoomAudience | undefined;
    /** The server's live position on the copy's track; undefined when it holds none. */
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    readonly serverPeerId: string;
    readonly qosProvider: ALQosInputProvider | undefined;
    readonly nowMs: number;
}

/**
 * The live answer to a WS-leg copy the server refused after its position on the track already passed the copy's
 * sequence (ruling 8): it will never forward the copy, so it tells the origin so, as RTC's `before-entry` NACK does. A
 * receipted copy gets its terminal receipt, every recipient outside; a copy that asked for a report gets one naming
 * every recipient dropped. Nothing is written: a lost answer heals itself, since the origin sends the copy again and
 * the copy is answered again. None for a copy the server's position has not passed, or that asked for no report.
 */
export function toWsQueueBoxServerStaleCopyAnswer(input: ToWsQueueBoxServerStaleCopyAnswerInput): readonly ALMessage[] {
    const { message, originPeerId, serverPeerId, nowMs } = input;
    const seq = message.ordering?.seq;
    if (
        message.ordering?.reportAudience !== true || seq === undefined ||
        (input.snapshot?.lastContiguousSeq ?? 0) < seq
    ) {
        return [];
    }
    const audience = toWsQueueBoxServerReceiptAudience(message, originPeerId, input.roomAudience);
    const audiencePeerIds = audience?.recipientPeerIds ?? [];
    const report = toWsQueueBoxServerOrderingReport({
        message,
        audiencePeerIds,
        droppedPeerIds: audiencePeerIds,
        serverPeerId,
        nowMs
    });
    const terms = resolveWsQueueBoxServerReceiptTerms({
        message,
        originPeerId,
        serverPeerId,
        qosProvider: input.qosProvider
    });
    const opening = terms === undefined || audience === undefined
        ? undefined
        : toWsQueueBoxServerReceiptOpening({
            message,
            originPeerId,
            neverSentRecipientPeerIds: [],
            audience,
            terms,
            nowMs
        });
    const receipt = opening === undefined ? undefined : toWsQueueBoxServerReceiptControlMessage(
        toWsQueueBoxServerEndedReceipt({
            phase: 'complete',
            opening,
            confirmedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: opening.expectedRecipientPeerIds,
            endedAtEpochMs: nowMs
        }),
        serverPeerId
    );
    return [...(receipt === undefined ? [] : [receipt]), ...(report === undefined ? [] : [report])];
}
