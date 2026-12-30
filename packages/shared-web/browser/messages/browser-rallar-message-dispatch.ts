import {
    computeALStorageAvailability,
    type BrowserALStorageAvailability
} from '@shared-web/browser/al-runtime/browser-al-storage-availability.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { toALMissingRecipientsMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALAckAlgo, ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { toALSequenceTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import type { ALChannelPurpose } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import { toALMessageTrace } from '@shared/al-contracts/trace/to-al-message-trace.ts';
import { isALLogicalReceiptMode } from '@shared/al-contracts/validate-al-ack-support.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliveryDurabilityDowngrade,
    ALDeliveryHopAcceptance,
    ALDeliverySettlement,
    ALDeliverySettlementSink
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    isALDeliveryAdmissionFallbackVerdict,
    isALDeliveryFallbackPastDeadline
} from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import { describeOrderedTrackRateRefusal } from '@shared/alm/outbound/admission/sequencing/admit-al-outbound-ordered-track-rate.ts';
import { toALOrderedTrackRateTrackId } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundEnqueueResult
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALStorageUnavailable } from '@shared/alm/storage/al-storage-unavailable.ts';
import { toRoomStays } from '@shared/api/group-presence/to-room-stays.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import { isRallarServerWsCarriedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-carried-topic.ts';
import { isRallarServerWsGrantedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-granted-topic.ts';
import { isRallarServerWsLiveOnlyMessage } from '@shared/api/ws-topic-policy/is-rallar-server-ws-live-only-message.ts';
import { isRallarServerWsOversizedPayload } from '@shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts';
import { isRallarServerWsRefusedLivePublication } from '@shared/api/ws-topic-policy/is-rallar-server-ws-refused-live-publication.ts';
import { isRallarServerWsRoomlessRoomTopicSend } from '@shared/api/ws-topic-policy/is-rallar-server-ws-roomless-room-topic-send.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-topic-declaration.ts';
import type { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { readBrowserServerExpiryEpochMs } from '../connection/server-clock/browser-server-clock-session.ts';

import type { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { resolveRequiredRtcCaptureFailure } from '@shared-web/browser/connection/browser-rtc-capture-intent.ts';
import { RallarRtcCaptureUnverifiedError } from '@shared-web/browser/connection/rallar-rtc-capture-unverified-error.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { BrowserOrderedTrackStorage } from './browser-ordered-track-storage.ts';
import type { BrowserRallarDeliveryRegistry } from './browser-rallar-delivery-registry.ts';
import { BrowserServerPath } from './browser-server-path.ts';
import type { BrowserSessionDeliveries } from './browser-session-deliveries.ts';
import type { BrowserPublicationRequest, BrowserPublicationStages } from './publication/browser-publication-stages.ts';
import type {
    RallarMessageHandle,
    RallarStorageUnavailablePolicy,
    RallarTypedMessageChannelDefinition
} from './rallar-message-contracts.ts';

/** What the strategy does after one carrier leg: hand the send to the fallback carrier, stop, or expire it. */
export type BrowserFallbackDisposition = 'retry' | 'stop' | 'expired';

interface CapturedMessageAdmission {
    readonly message: ALMessage;
    readonly verdict: ALDeliveryAdmissionVerdict;
    readonly trackedReceiptAlgo: ALAckAlgo;
    readonly durabilityDowngrade: ALDeliveryDurabilityDowngrade | undefined;
    /** What an RTC leg's fan-out decided per hop; undefined where the carrier planned none. */
    readonly hopAcceptance: ALDeliveryHopAcceptance | undefined;
}

/** The settlement epoch a leg settles in, and its task's turn on its ordering track. */
interface LegScope {
    readonly lifetime: BrowserDeliverySettlements.Epoch;
    readonly turn: KeyedSerialRuns.Turn;
}

/** A WS admission whose track task outlived its hold bound: a later sequence of its track may already be on WS. */
const TRACK_TURN_LOST: ALDeliveryAdmissionVerdict = {
    kind: 'failed',
    detail: 'Its ordering track\'s task held the track past its bound, so a later sequence may already be on WS.'
};

/** The verdict of one carrier leg and what the strategy does next with it. */
interface CarrierAdmission {
    readonly msgId: string;
    readonly traceId: string;
    readonly carrier: ALDeliveryCarrier;
    readonly verdict: ALDeliveryAdmissionVerdict;
    readonly trackedReceiptAlgo: ALAckAlgo;
    readonly fallback: BrowserFallbackDisposition;
    readonly hopAcceptance: ALDeliveryHopAcceptance | undefined;
}

export namespace BrowserRallarMessageDispatch {
    export interface Delivery {
        readonly requestedConfiguration: RtcSignalingDiagnostics.CaptureConfiguration | undefined;
        readonly rtcCapture: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt>;
        readonly context: ApiMiddleware;
        readonly carrier: ALDeliveryCarrier;
        readonly message: ALMessage;
        readonly canFallback: boolean;
        /** Its channel's; undefined for a send without a channel, and for one a reload resumed. */
        readonly purpose: ALChannelPurpose | undefined;
        /** The leg takes over a copy another carrier already admitted (D56), with the sequence that admission fixed. */
        readonly admittedCopy: boolean;
        readonly payloadIssues: readonly RallarValidationIssue[];
        /** A lane send's is `members`; a channel's `granted` must agree with the advertised topic policy. */
        readonly access: RallarTypedMessageChannelDefinition['access'];
        readonly onStorageUnavailable: RallarStorageUnavailablePolicy;
        /** Defined exactly for a live channel's send, which is staged and paced before its first leg (D471). */
        readonly publication: BrowserPublicationRequest | undefined;
    }

    export interface Input {
        readonly deliveries: BrowserRallarDeliveryRegistry;
        readonly sessionDeliveries: BrowserSessionDeliveries;
        /** Built before `deliveries`, whose cancel reaches them before the carriers (D479); its owner stops them at session end. */
        readonly publicationStages: BrowserPublicationStages;
        /** The session principal's effective permissions on a topic in the room's cached snapshot; none cached, undefined. */
        readPublicationPermissions(roomRef: GroupRef, topicId: string): GroupPublicationTopicPermissions | undefined;
        /** The active sessions of the room's cached snapshot; none cached, undefined. */
        readRoomSessions(roomRef: GroupRef): readonly GroupPresenceSession[] | undefined;
    }
}

/**
 * Owns admission and carrier fallback after the sender opens the caller's handle, and the publication stages a
 * live send waits in for its opportunity; the connect's close or the session's end stops them.
 */
export class BrowserRallarMessageDispatch {
    private readonly input: BrowserRallarMessageDispatch.Input;
    /** Whether each room track the page sends on is stored at its receivers, fixed by the track's first send. */
    private readonly trackStorage = new BrowserOrderedTrackStorage();
    private readonly serverPath = new BrowserServerPath();

    constructor(input: BrowserRallarMessageDispatch.Input) {
        this.input = input;
    }

    /** A send its admission refuses settles at once; a live one is staged, and its leg waits for its opportunity. */
    send(delivery: BrowserRallarMessageDispatch.Delivery): void {
        this.verifyCapture(delivery);
        const epoch = this.input.sessionDeliveries.capture(delivery.context);
        if (!epoch) {
            this.input.deliveries.release(delivery.message.id.msgId);
            return;
        }
        const refusal = this.readAdmissionRefusal(delivery);
        const { publication } = delivery;
        if (refusal === undefined && publication !== undefined) {
            this.input.publicationStages.stage({
                delivery: { ...delivery, publication },
                epoch,
                writeLeg: async () => await this.writeOpportunityLeg({ ...delivery, publication }, epoch)
            });
            return;
        }
        void this.admitOfferedLeg(toRefusedLeg(delivery, refusal), epoch, refusal);
    }

    /**
     * Watches every RTC leg of an `rtc-with-ws-fallback` send a reload resumed (P4), durable or restored by the
     * checkpoint, once this page owns the session's durable work, in the connect's epoch: each hands over as a live leg
     * does, its WS re-admission built from the stored envelope. The carrier's durable and checkpoint lanes claim none of
     * their work before these watches exist. No caller holds a resumed send's handle, so its end is stated as a
     * `resumed-send-outcome` diagnostic (ruling 4). A stored row the read refuses is skipped alone and stated as
     * `resumed-send-refused`; a read that fails is reported and watches nothing. Never rejects.
     */
    async watchResumedLegs(context: ApiMiddleware): Promise<void> {
        await context.middleware.rtcRxStreamer.watchResumedFallbacks((resumed) => this.watchResumed(context, resumed))
            .catch((caught) => {
                console.error('AL resumed RTC sends could not be read; none hands over to WS', toError(caught));
            });
    }

    private watchResumed(context: ApiMiddleware, resumed: readonly ALMessage[]): void {
        const lifetime = this.input.sessionDeliveries.capture(context);
        if (lifetime === undefined) {
            return;
        }
        // A send this page already observes keeps its own entry and watch, and its caller holds its handle.
        for (const message of resumed.filter(({ id }) => !this.input.deliveries.observes(id.msgId))) {
            const wsLeg = toResumedWsLeg(context, message);
            const handle = this.input.deliveries.watchResumed({
                message,
                context,
                readmit: async (turn) => {
                    await this.writeTurnLeg(wsLeg, { lifetime, turn }, this.readAdmissionRefusal(wsLeg));
                }
            }, () => context.serverTime.readWindow().right?.latestEpochMs);
            void writeResumedSendOutcome(context, message, handle);
        }
    }

    /**
     * A staged value's leg, once its opportunity selected it. A value refused here, expired on the stage for one,
     * settles as it stands. Any other edge-ordered value is stamped now, and the stamped envelope is judged again:
     * the payload limit counts the wrapper. Answers the verdict of the last carrier it was offered to.
     */
    private async writeOpportunityLeg(
        delivery: BrowserPublicationStages.LiveDelivery,
        epoch: BrowserDeliverySettlements.Epoch
    ): Promise<BrowserPublicationStages.LegVerdict | undefined> {
        const refusal = this.readAdmissionRefusal(delivery);
        const { stampAtOpportunity } = delivery.publication;
        if (refusal !== undefined || stampAtOpportunity === undefined) {
            return await this.admitOfferedLeg(toRefusedLeg(delivery, refusal), epoch, refusal);
        }
        const stamped = { ...delivery, ...stampAtOpportunity(delivery.message) };
        const stampedRefusal = this.readAdmissionRefusal(stamped);
        return await this.admitOfferedLeg(toRefusedLeg(stamped, stampedRefusal), epoch, stampedRefusal);
    }

    private verifyCapture(delivery: BrowserRallarMessageDispatch.Delivery): void {
        if (delivery.requestedConfiguration === undefined) {
            return;
        }
        const reason = this.readCaptureFailure(delivery);
        if (reason !== undefined) {
            this.input.deliveries.release(delivery.message.id.msgId);
            throw new RallarRtcCaptureUnverifiedError({
                requestedConfiguration: delivery.requestedConfiguration,
                rtcCapture: delivery.rtcCapture,
                reason
            });
        }
    }

    private readCaptureFailure(
        delivery: BrowserRallarMessageDispatch.Delivery
    ): RallarRtcCaptureUnverifiedError.Reason | undefined {
        return delivery.requestedConfiguration === undefined
            ? undefined
            : this.input.sessionDeliveries.captureOwnershipFailure(delivery.context) ??
                resolveRequiredRtcCaptureFailure(delivery.requestedConfiguration, delivery.rtcCapture);
    }

    /**
     * Charge before any track wait. First admission, storage downgrade and fallback share this offer. Answers the last
     * leg's verdict, or undefined when the connect's epoch closed before it had one.
     */
    private async admitOfferedLeg(
        delivery: BrowserRallarMessageDispatch.Delivery,
        lifetime: BrowserDeliverySettlements.Epoch,
        refusal: CapturedMessageAdmission | undefined
    ): Promise<BrowserPublicationStages.LegVerdict | undefined> {
        const { message, context } = delivery;
        const canAdmit = refusal === undefined ||
            (delivery.canFallback && isALDeliveryAdmissionFallbackVerdict(refusal.verdict));
        const trackKey = canAdmit ? toALOrderedTrackRateTrackId(message) : undefined;
        if (trackKey === undefined) {
            return await this.writeOrderedLeg(delivery, lifetime, refusal);
        }

        const ledger = context.middleware.orderedTrackRate;
        const msgId = message.id.msgId;
        const nowMs = context.serverTime.readWorkEpochMs();
        // A mix the offer already sees is refused before it spends the track's rate; the copy decides (`writeChannelAdmission`).
        const mixed = this.trackStorage.readRefusal(message, resolveStorageDowngrade(delivery));
        if (mixed !== undefined) {
            const rejected = toUnadmittedAdmission(message, { kind: 'refused', reason: 'unsupported', detail: mixed });
            return await this.writeOrderedLeg({ ...delivery, canFallback: false }, lifetime, rejected);
        }
        const denied = ledger.beginOffer({ msgId, trackKey, nowMs });
        if (denied !== undefined) {
            const rejected = toUnadmittedAdmission(message, {
                kind: 'refused',
                reason: 'capacity',
                limit: denied.limit,
                detail: describeOrderedTrackRateRefusal(denied)
            });
            return await this.writeOrderedLeg({ ...delivery, canFallback: false }, lifetime, rejected);
        }
        try {
            return await this.writeOrderedLeg(delivery, lifetime, refusal);
        }
        finally {
            ledger.endOffer(msgId);
        }
    }

    /**
     * One carrier leg, in its track's order where it has one (`writeTurnLeg`). A leg that can send a sequence of
     * its track to WS first -- a fallback send's first RTC leg, with its admission-time fallback, and any WS first
     * admission -- runs in its track's order with the track's hand-overs, so it finds every lower leg of the track
     * the fallback owner holds (ruling 9). A leg already refused admits nothing on either carrier, so it settles at once.
     */
    private async writeOrderedLeg(
        delivery: BrowserRallarMessageDispatch.Delivery,
        lifetime: BrowserDeliverySettlements.Epoch,
        refusal: CapturedMessageAdmission | undefined
    ): Promise<BrowserPublicationStages.LegVerdict | undefined> {
        return await this.input.deliveries.runInTrackOrder(
            refusal === undefined && isTrackOrderedLeg(delivery) ? toALSequenceTrackKey(delivery.message) : undefined,
            async (turn) => await this.writeTurnLeg(delivery, { lifetime, turn }, refusal)
        );
    }

    /** One leg inside its task's turn on its track, whose failure is stated as its admission and never thrown. */
    private async writeTurnLeg(
        delivery: BrowserRallarMessageDispatch.Delivery,
        scope: LegScope,
        refusal: CapturedMessageAdmission | undefined
    ): Promise<BrowserPublicationStages.LegVerdict | undefined> {
        const { lifetime } = scope;
        return await this.writeCapturedMessage(delivery, scope, refusal).catch((caught) => {
            const verdict: ALDeliveryAdmissionVerdict = { kind: 'failed', detail: toError(caught).message };
            if (lifetime.isOpen()) {
                lifetime.settlements[delivery.carrier]({
                    kind: 'admission',
                    msgId: delivery.message.id.msgId,
                    traceId: delivery.message.id.traceId,
                    carrier: delivery.carrier,
                    atMs: delivery.context.serverTime.readWorkEpochMs(),
                    verdict,
                    trackedReceiptAlgo: 'none'
                });
            }
            return { carrier: delivery.carrier, verdict };
        });
    }

    /**
     * A WS first admission takes its track's lower legs first. A task whose turn no longer holds the track takes none
     * and admits nothing on WS: its leg fails (`TRACK_TURN_LOST`), read just before the WS admission.
     */
    private async writeCapturedMessage(
        delivery: BrowserRallarMessageDispatch.Delivery,
        scope: LegScope,
        refusal: CapturedMessageAdmission | undefined
    ): Promise<BrowserPublicationStages.LegVerdict | undefined> {
        const { lifetime, turn } = scope;
        if (!lifetime.isOpen()) {
            return undefined;
        }
        const mintTrackKey = toWsMintTrackKey(delivery, refusal);
        if (mintTrackKey !== undefined && turn.holdsKey()) {
            await this.input.deliveries.handOverTrack(mintTrackKey, delivery.context, turn);
        }
        const result = refusal ?? this.readServerPath(delivery) ?? (delivery.carrier === 'ws' && !turn.holdsKey()
            ? toUnadmittedAdmission(delivery.message, TRACK_TURN_LOST)
            : await this.writeChannelAdmission(delivery, lifetime));
        if (result === undefined || !lifetime.isOpen()) {
            return undefined;
        }
        this.input.deliveries.updateDeadline(result.message);
        const sink = lifetime.settlements[delivery.carrier];
        const admission = this.toCarrierAdmission(delivery, result);
        this.watchFallbackLeg(delivery, result, lifetime);
        if (result.durabilityDowngrade !== undefined) {
            sink(
                toDurabilityDowngradeSettlement(
                    admission,
                    result.durabilityDowngrade,
                    delivery.context.serverTime.readWorkEpochMs()
                )
            );
        }
        writeCarrierAdmissionSettlements(sink, admission, delivery.context.serverTime.readWorkEpochMs());
        wakeQueueBoxEngineIfQueued(delivery.context.middleware.qboxEngine, result);
        if (admission.fallback === 'retry') {
            writeCongestionHandOverDiagnostic(delivery, result, delivery.context.serverTime.readWorkEpochMs());
            const fallback: BrowserRallarMessageDispatch.Delivery = {
                ...delivery,
                carrier: delivery.carrier === 'rtc' ? 'ws' : 'rtc',
                message: result.message,
                canFallback: false
            };
            return await this.writeCapturedMessage(fallback, scope, this.readAdmissionRefusal(fallback));
        }
        const end = toCarrierAdmissionEndSettlement(admission, delivery.context.serverTime.readWorkEpochMs());
        if (end) {
            sink(end);
        }
        return { carrier: delivery.carrier, verdict: result.verdict };
    }

    /**
     * The refusal that hands a live value's or a notification's RTC leg to WS while a peer link stands still (D1448). A
     * leg stays on RTC when the server does not answer, refuses the publication or had its share, and when it is
     * ordered: its track goes to WS as a whole, with the commands on it.
     */
    private readServerPath(
        delivery: BrowserRallarMessageDispatch.Delivery
    ): CapturedMessageAdmission | undefined {
        const { purpose, context } = delivery;
        if (
            delivery.carrier !== 'rtc' || !delivery.canFallback || purpose === undefined || purpose === 'command' ||
            toALSequenceTrackKey(delivery.message) !== undefined
        ) {
            return undefined;
        }
        const { webRtcConnectionService, webSocketQueueBox } = context.middleware;
        const readNowMs = () => context.serverTime.readWorkEpochMs();
        const goesOverServer = this.serverPath.isOpen({
            connections: webRtcConnectionService,
            socket: webSocketQueueBox.socket.ws,
            readNowMs
        }) && this.readPublicationRefusal({ ...delivery, carrier: 'ws' }) === undefined &&
            this.serverPath.takePlace(purpose, readNowMs());
        return goesOverServer
            ? toUnadmittedAdmission(delivery.message, {
                kind: 'refused',
                reason: 'congested',
                detail: 'A peer link stands still, so the message goes over the server.'
            })
            : undefined;
    }

    /**
     * Where a room send's copy takes its final durability, and so where its track's setting is checked and fixed: storage
     * read missing, or a store write that failed for storage (it committed nothing, the sequence its transaction took
     * included), sends it unstored or refuses it. Storage that changed after the offer is read here, past the track's
     * rate the offer charged. The downgrade, and the capture fence it reads, follow the storage admission's settling.
     */
    private async writeChannelAdmission(
        delivery: BrowserRallarMessageDispatch.Delivery,
        lifetime: BrowserDeliverySettlements.Epoch
    ): Promise<CapturedMessageAdmission | undefined> {
        const admitted = await this.writeStorageAdmission(delivery);
        return admitted.verdict.kind === 'storage-unavailable' && delivery.onStorageUnavailable !== 'refuse'
            ? await this.writeDowngradedAdmission(delivery, lifetime, admitted.verdict)
            : toCapturedAdmission(admitted, undefined);
    }

    /**
     * A durable or checkpoint message skips the carrier while storage is missing for the document, and a checkpoint
     * message also while a checkpoint store lags beyond its bound; any durable admission that reaches the carrier
     * re-decides the connect's availability. A send that reaches the carrier as it asks first joins its track.
     */
    private async writeStorageAdmission(
        delivery: BrowserRallarMessageDispatch.Delivery
    ): Promise<ALOutboundEnqueueResult> {
        const { message } = delivery;
        const storage = delivery.context.middleware.storageAvailability;
        const durability = toRequestedDurability(message);
        const skipped = resolveStorageLaneSkip(storage, durability);
        if (skipped !== undefined) {
            return toUncarriedResult(message, { kind: 'storage-unavailable', ...skipped });
        }
        const mixed = this.trackStorage.readRefusal(message, undefined);
        if (mixed !== undefined) {
            return toUncarriedResult(message, { kind: 'refused', reason: 'unsupported', detail: mixed });
        }
        // The fix is in the turn of the check above, so two sends offered together cannot both pass it.
        const fix = this.trackStorage.setTrack(message, undefined);
        let admitted: ALOutboundEnqueueResult | undefined;
        try {
            admitted = await writeCarrierOutboxAdmission(delivery.context, delivery, message);
        }
        finally {
            this.releaseUncarriedTrack(fix, admitted);
        }
        recordStorageVerdict(storage, admitted.verdict, durability);
        return admitted;
    }

    /** A copy no carrier took leaves its track as it was, unless another send joined it meanwhile. */
    private releaseUncarriedTrack(
        fix: BrowserOrderedTrackStorage.Fix | undefined,
        admitted: ALOutboundEnqueueResult | undefined
    ): void {
        if (admitted === undefined || !isCarrierOwnedVerdict(admitted.verdict)) {
            this.trackStorage.releaseTrack(fix);
        }
    }

    /** A send storage cannot keep: refused when its track is stored, else sent unstored. */
    private async writeDowngradedAdmission(
        delivery: BrowserRallarMessageDispatch.Delivery,
        lifetime: BrowserDeliverySettlements.Epoch,
        unavailable: ALStorageUnavailable
    ): Promise<CapturedMessageAdmission | undefined> {
        const mixed = this.trackStorage.readRefusal(delivery.message, unavailable);
        if (mixed !== undefined) {
            return toUnadmittedAdmission(delivery.message, { kind: 'refused', reason: 'unsupported', detail: mixed });
        }
        const failure = this.readCaptureFailure(delivery);
        if (!lifetime.isOpen()) {
            return undefined;
        }
        if (failure !== undefined) {
            return toUnadmittedAdmission(delivery.message, { kind: 'failed', detail: failure });
        }
        const downgrade: ALDeliveryDurabilityDowngrade = {
            requested: toRequestedDurability(delivery.message),
            cause: unavailable.cause
        };
        const fix = this.trackStorage.setTrack(delivery.message, unavailable);
        let admitted: ALOutboundEnqueueResult | undefined;
        try {
            admitted = await writeCarrierOutboxAdmission(
                delivery.context,
                delivery,
                toVolatileALMessage(delivery.message)
            );
        }
        finally {
            this.releaseUncarriedTrack(fix, admitted);
        }
        return toCapturedAdmission(admitted, downgrade);
    }

    private toCarrierAdmission(
        delivery: BrowserRallarMessageDispatch.Delivery,
        result: CapturedMessageAdmission
    ): CarrierAdmission {
        return {
            msgId: delivery.message.id.msgId,
            traceId: delivery.message.id.traceId,
            carrier: delivery.carrier,
            verdict: result.verdict,
            trackedReceiptAlgo: result.trackedReceiptAlgo,
            fallback: delivery.canFallback
                ? computeFallbackDisposition(
                    result.verdict,
                    result.message.constraints?.expiresAtMs,
                    readBrowserServerExpiryEpochMs(delivery.context.serverTime)
                )
                : 'stop',
            hopAcceptance: result.hopAcceptance
        };
    }

    /** An admitted RTC leg of `rtc-with-ws-fallback` may still hand over after admission (D56); `ws-then-rtc` does not (Q1). */
    private watchFallbackLeg(
        delivery: BrowserRallarMessageDispatch.Delivery,
        result: CapturedMessageAdmission,
        lifetime: BrowserDeliverySettlements.Epoch
    ): void {
        if (!delivery.canFallback || delivery.carrier !== 'rtc' || !isCarrierOwnedVerdict(result.verdict)) {
            return;
        }
        const wsLeg: BrowserRallarMessageDispatch.Delivery = {
            ...delivery,
            carrier: 'ws',
            message: result.message,
            canFallback: false,
            admittedCopy: true
        };
        const sessionsAtSend = this.readTargetRoomSessions(result.message);
        this.input.deliveries.watchFallback({
            message: result.message,
            context: delivery.context,
            readmit: async (turn) => {
                const missing = {
                    ...wsLeg,
                    message: this.readMissingRecipientsCopy(delivery.context, result.message, sessionsAtSend)
                };
                await this.writeTurnLeg(missing, { lifetime, turn }, this.readAdmissionRefusal(missing));
            }
        });
    }

    /**
     * What the server gets of a handed-over message: a copy for the recipients that did not confirm it to this sender, and
     * for those that confirmed and are in the room under another stay than at the send, whose page may be a new one.
     *
     * The whole audience is named of a message this page stores, since one that dies between the saves of its two carriers
     * hands it over again whole and its WS store refuses a copy that differs; of one the server does not send live only,
     * whose stored receipt completes only by a confirmation it saw itself; and while no room is cached to tell the stays.
     */
    private readMissingRecipientsCopy(
        { middleware }: ApiMiddleware,
        message: ALMessage,
        sessionsAtSend: readonly GroupPresenceSession[] | undefined
    ): ALMessage {
        const { wsTopicPolicy, webSocketQueueBox } = middleware;
        const isLiveOnly = toRequestedDurability(message) === 'volatile' &&
            isRallarServerWsLiveOnlyMessage(wsTopicPolicy, message, webSocketQueueBox.serverPeerId ?? '');
        const evidence = this.input.deliveries.getHandle(message.id.msgId)?.lifecycle().evidence;
        const sessions = this.readTargetRoomSessions(message);
        if (
            !isLiveOnly || sessions === undefined || evidence?.receiptMode === undefined ||
            !isALLogicalReceiptMode(evidence.receiptMode)
        ) {
            return message;
        }
        const staysAtSend = toRoomStays(sessionsAtSend ?? []);
        const stays = toRoomStays(sessions);
        const confirmedPeerIds = evidence.confirmedRecipientPeerIds.filter((peerId) =>
            !stays.has(peerId) || stays.get(peerId) === staysAtSend.get(peerId)
        );
        return toALMissingRecipientsMessage(message, confirmedPeerIds);
    }

    private readTargetRoomSessions(message: ALMessage): readonly GroupPresenceSession[] | undefined {
        const roomRef = readALTargetGroupRef(message);
        return roomRef && this.input.readRoomSessions(roomRef);
    }

    private readAdmissionRefusal(
        delivery: BrowserRallarMessageDispatch.Delivery
    ): CapturedMessageAdmission | undefined {
        try {
            const { message } = delivery;
            const validated = decodeALMessageValue(message);
            const issue = delivery.payloadIssues[0];
            if (issue) {
                return toUnadmittedAdmission(message, { kind: 'refused', reason: 'oversized', detail: issue.message });
            }
            if (validated.left) {
                return toUnadmittedAdmission(message, {
                    kind: 'refused',
                    reason: validated.left.code,
                    detail: validated.left.message
                });
            }
            if (
                message.constraints?.expiresAtMs !== undefined &&
                message.constraints.expiresAtMs <= readBrowserServerExpiryEpochMs(delivery.context.serverTime)
            ) {
                return toUnadmittedAdmission(message, {
                    kind: 'expired',
                    detail: 'Message deadline elapsed before carrier admission.'
                });
            }
            const publicationRefusal = this.readPublicationRefusal(delivery);
            if (publicationRefusal !== undefined) {
                return toUnadmittedAdmission(message, publicationRefusal);
            }
            this.verifyCapture(delivery);
            return undefined;
        }
        catch (caught) {
            if (caught instanceof RallarRtcCaptureUnverifiedError) {
                throw caught;
            }
            return toUnadmittedAdmission(delivery.message, { kind: 'failed', detail: toError(caught).message });
        }
    }

    /**
     * The advertised topic policy, asked in the WS server's own order: the topic, its payload limit, its fanout, then
     * participation and scope. A topic's limit is its declared one, else the WS server's own on a topic the server
     * carries; it binds every leg, and a topic the server does not carry has none. A fanout is what the WS server does
     * with its own copy, so it binds no leg on a topic the server does not carry; participation binds a granted topic id
     * on every leg, carried or not. A topic is granted exactly when the policy declares it so; a granted delivery names
     * its room, and the cached snapshot's publish refusal is advisory and spares either carrier; without one the server
     * decides (D500). Any other topic's declared `room` scope binds every leg: its send names a room `GroupRef`, as the
     * server asks before its room authorizer.
     */
    private readPublicationRefusal(
        delivery: BrowserRallarMessageDispatch.Delivery
    ): ALDeliveryAdmissionVerdict | undefined {
        const { message, access } = delivery;
        const { wsTopicPolicy: policy, webSocketQueueBox } = delivery.context.middleware;
        const topicId = message.route.topicId;
        const carried = isRallarServerWsCarriedTopic(policy, message);
        if (!carried && delivery.carrier === 'ws') {
            return toUnsupported('The WS server carries no such topic.');
        }
        const declaration = resolveRallarServerWsTopicDeclaration(policy.topics, message);
        const payloadLimitRefusal = resolvePayloadLimitRefusal(policy, declaration, message);
        if (payloadLimitRefusal !== undefined) {
            return payloadLimitRefusal;
        }
        // A connect that knows no server peer addresses no unicast to it.
        if (carried && isRallarServerWsRefusedLivePublication(policy, message, webSocketQueueBox.serverPeerId ?? '')) {
            return toUnsupported('A live publication never enters the outbox this topic is stored in.');
        }
        if (!isRallarServerWsGrantedTopic(policy.topics, topicId)) {
            if (access === 'granted') {
                return toUnsupported('The server does not declare this topic granted.');
            }
            return isRallarServerWsRoomlessRoomTopicSend(declaration, message)
                ? { kind: 'refused', reason: 'unauthorized', detail: 'A room-scoped topic\'s send names a room.' }
                : undefined;
        }
        const roomRef = readALTargetGroupRef(message);
        if (roomRef === undefined) {
            return toUnsupported('A granted topic\'s send names a room.');
        }
        return this.input.readPublicationPermissions(roomRef, topicId)?.publish === false
            ? { kind: 'refused', reason: 'no-publish-grant', detail: 'The room grants this principal no publish.' }
            : undefined;
    }
}

/**
 * The WS leg that takes over a resumed RTC leg: the stored envelope, already admitted and judged once, so it carries
 * no payload issue of its own. The envelope records no channel access: the WS server judges a granted topic's
 * publication by the room's grants, as the dispatch's own topic check does, whichever access a send declared. Nor
 * does it record the channel's storage-unavailable policy, so the leg refuses: a durable send the reload resumed from
 * storage is never downgraded to a volatile copy, which would end its durability without the caller that chose it.
 */
function toResumedWsLeg(context: ApiMiddleware, message: ALMessage): BrowserRallarMessageDispatch.Delivery {
    return {
        requestedConfiguration: undefined,
        rtcCapture: Object.freeze({ status: 'unavailable', reason: 'absent' }),
        context,
        carrier: 'ws',
        message,
        canFallback: false,
        purpose: undefined,
        admittedCopy: true,
        payloadIssues: [],
        access: 'members',
        onStorageUnavailable: 'refuse',
        publication: undefined
    };
}

/** States the terminal state a resumed send's lifecycle reached, as no caller holds its handle (ruling 4). */
async function writeResumedSendOutcome(
    context: ApiMiddleware,
    message: ALMessage,
    handle: RallarMessageHandle
): Promise<void> {
    const { lifecycle } = await handle.wait();
    writeALOutboundRuntimeDiagnostic(context.middleware.outboundDiagnostics, {
        kind: 'resumed-send-outcome',
        msgId: message.id.msgId,
        state: lifecycle.state,
        atMs: context.serverTime.readWorkEpochMs(),
        ...toALMessageTrace(message)
    });
}

/** An oversized payload's refusal names the limit it is over: its topic's declared one, else the WS server's own. */
function resolvePayloadLimitRefusal(
    policy: RallarServerWsTopicPolicy,
    declaration: RallarServerWsTopicPolicy.Topic | undefined,
    message: ALMessage
): ALDeliveryAdmissionVerdict | undefined {
    if (!isRallarServerWsOversizedPayload(policy, message)) {
        return undefined;
    }
    return {
        kind: 'refused',
        reason: 'oversized',
        detail: declaration?.maxPayloadBytes !== undefined
            ? 'The payload is over its topic\'s declared limit.'
            : 'The payload is over the WS server\'s own limit.'
    };
}

function toUnsupported(detail: string): ALDeliveryAdmissionVerdict {
    return { kind: 'refused', reason: 'unsupported', detail };
}

/** An RTC leg carries a topic the WS server does not: a peer-only topic, by design. */
function isUncarriedWsLeg(delivery: BrowserRallarMessageDispatch.Delivery): boolean {
    return delivery.carrier === 'ws' &&
        !isRallarServerWsCarriedTopic(delivery.context.middleware.wsTopicPolicy, delivery.message);
}

/**
 * An origin refusal binds every carrier, so it ends the send on its first leg; only a WS leg's uncarried topic is
 * the other carrier's to carry.
 */
function toRefusedLeg(
    delivery: BrowserRallarMessageDispatch.Delivery,
    refusal: CapturedMessageAdmission | undefined
): BrowserRallarMessageDispatch.Delivery {
    return refusal === undefined || isUncarriedWsLeg(delivery) ? delivery : { ...delivery, canFallback: false };
}

/**
 * A leg refused for its carrier's backpressure that the strategy hands to the other carrier is a congestion
 * decision of its own (D186); the carrier already reported its drop. The priority is the message's own
 * effective one: the dispatch holds no QoS provider.
 */
function writeCongestionHandOverDiagnostic(
    delivery: BrowserRallarMessageDispatch.Delivery,
    result: CapturedMessageAdmission,
    atMs: number
): void {
    if (result.verdict.kind !== 'refused' || result.verdict.reason !== 'congested') {
        return;
    }
    writeALOutboundRuntimeDiagnostic(delivery.context.middleware.outboundDiagnostics, {
        kind: 'congestion',
        carrier: delivery.carrier,
        cause: 'backpressured',
        action: 'hand-over',
        priority: normalizeALQosPolicy(result.message).effective.congestion.opts.priority,
        msgId: result.message.id.msgId,
        atMs,
        ...toALMessageTrace(result.message)
    });
}

/**
 * The track a WS first admission mints its next sequence on, so every lower leg of it still on RTC is handed over
 * first, inside the leg's track order (`writeOrderedLeg`); none for a refused leg or a handed-over copy, which keeps its
 * sequence.
 */
function toWsMintTrackKey(
    delivery: BrowserRallarMessageDispatch.Delivery,
    refusal: CapturedMessageAdmission | undefined
): string | undefined {
    return delivery.carrier === 'ws' && !delivery.admittedCopy && refusal === undefined
        ? toALSequenceTrackKey(delivery.message)
        : undefined;
}

/** A fallback send's first RTC leg, or a WS first admission: the legs that can send a sequence of a track to WS first. */
function isTrackOrderedLeg(delivery: BrowserRallarMessageDispatch.Delivery): boolean {
    return delivery.carrier === 'rtc' ? delivery.canFallback : !delivery.admittedCopy;
}

function toUncarriedResult(message: ALMessage, verdict: ALDeliveryAdmissionVerdict): ALOutboundEnqueueResult {
    return { verdict, message, entries: [], trackedReceiptAlgo: 'none' };
}

function toUnadmittedAdmission(message: ALMessage, verdict: ALDeliveryAdmissionVerdict): CapturedMessageAdmission {
    return { message, verdict, trackedReceiptAlgo: 'none', durabilityDowngrade: undefined, hopAcceptance: undefined };
}

/** Why missing storage would send this send unstored; `undefined` for one sent as it asks, or refused instead. */
function resolveStorageDowngrade(delivery: BrowserRallarMessageDispatch.Delivery): ALStorageUnavailable | undefined {
    return delivery.onStorageUnavailable === 'refuse'
        ? undefined
        : resolveStorageLaneSkip(
            delivery.context.middleware.storageAvailability,
            toRequestedDurability(delivery.message)
        );
}

function resolveStorageLaneSkip(
    storage: BrowserALStorageAvailability,
    durability: ALDurabilityAlgo
): ALStorageUnavailable | undefined {
    switch (durability) {
        case 'volatile':
            return undefined;
        case 'local-checkpoint':
            return storage.getCheckpointLaneSkip();
        case 'local-outbox':
        case 'local-inbox':
            return storage.getDurableLaneSkip();
    }
}

/** A checkpoint admission writes memory only, so it says nothing of IndexedDB; the owner's checkpoint still wants persistence. */
function recordStorageVerdict(
    storage: BrowserALStorageAvailability,
    verdict: ALDeliveryAdmissionVerdict,
    durability: ALDurabilityAlgo
): void {
    if (durability !== 'local-checkpoint') {
        storage.availability.accept(computeALStorageAvailability(storage.availability.get(), verdict));
    }
    if (verdict.kind === 'admitted' && (verdict.durable || durability === 'local-checkpoint')) {
        storage.requestPersistentStorage();
    }
}

function toCapturedAdmission(
    result: ALOutboundEnqueueResult,
    durabilityDowngrade: ALDeliveryDurabilityDowngrade | undefined
): CapturedMessageAdmission {
    return {
        message: result.message,
        verdict: result.verdict,
        trackedReceiptAlgo: result.trackedReceiptAlgo,
        durabilityDowngrade,
        hopAcceptance: result.hopAcceptance
    };
}

function toRequestedDurability(message: ALMessage): ALDurabilityAlgo {
    return message.qos?.durability?.algo ?? 'volatile';
}

function toVolatileALMessage(message: ALMessage): ALMessage {
    return { ...message, qos: { ...message.qos, durability: { algo: 'volatile' } } };
}

/** The carrier owns the message now: admitted, already held, or retained for its own replay. */
function isCarrierOwnedVerdict(verdict: ALDeliveryAdmissionVerdict): boolean {
    return verdict.kind === 'admitted' || verdict.kind === 'duplicate' ||
        verdict.kind === 'pending';
}

export interface CarrierOutboxLeg {
    readonly carrier: ALDeliveryCarrier;
    readonly canFallback: boolean;
    /** The WS leg of a post-admission hand-over (D56): its copy's sequence is fixed and never guarded. */
    readonly admittedCopy: boolean;
}

/** One carrier's own outbound admission of an envelope: the call a first send and its fallback both make. */
export async function writeCarrierOutboxAdmission(
    context: ApiMiddleware,
    leg: CarrierOutboxLeg,
    message: ALMessage
): Promise<ALOutboundEnqueueResult> {
    if (leg.carrier === 'rtc') {
        return await context.middleware.rtcRxStreamer.enqueueOutboxIfAbsent(
            message,
            leg.canFallback ? 'hand-over' : 'hold'
        );
    }
    return leg.admittedCopy
        ? await context.middleware.webSocketQueueBox.enqueueHandedOverIfAbsent(message)
        : await context.middleware.webSocketQueueBox.enqueueOutboxIfAbsent(message);
}

/** A verdict the declared list hands to the fallback carrier at admission (D42, D56), inside the deadline. */
export function computeFallbackDisposition(
    verdict: ALDeliveryAdmissionVerdict,
    expiresAtMs: number | undefined,
    nowMs: number
): BrowserFallbackDisposition {
    if (!isALDeliveryAdmissionFallbackVerdict(verdict)) {
        return 'stop';
    }
    return isALDeliveryFallbackPastDeadline(expiresAtMs, nowMs) ? 'expired' : 'retry';
}

/**
 * The hops an RTC leg's fan-out accepted and refused, which slice 2 narrows a WS leg by, then the leg's admission: stated
 * first, the hops are never late to an admission that ends the message.
 */
function writeCarrierAdmissionSettlements(
    sink: ALDeliverySettlementSink,
    admission: CarrierAdmission,
    atMs: number
): void {
    const { msgId, traceId, carrier, hopAcceptance } = admission;
    if (carrier === 'rtc' && hopAcceptance !== undefined) {
        sink({ kind: 'hop-acceptance', msgId, traceId, carrier, atMs, ...hopAcceptance });
    }
    sink(toCarrierAdmissionSettlement(admission, atMs));
}

/** A refusal the fallback carrier takes over is evidence of the refused leg, not the verdict: `rejected` is terminal. */
function toCarrierAdmissionSettlement(admission: CarrierAdmission, atMs: number): ALDeliverySettlement {
    const { msgId, traceId, carrier, verdict, trackedReceiptAlgo } = admission;
    return admission.fallback !== 'stop' && verdict.kind === 'refused'
        ? { kind: 'carrier-refused', msgId, traceId, carrier, atMs, reason: verdict.reason, detail: verdict.detail }
        : { kind: 'admission', msgId, traceId, carrier, atMs, verdict, trackedReceiptAlgo };
}

function toDurabilityDowngradeSettlement(
    admission: CarrierAdmission,
    downgrade: ALDeliveryDurabilityDowngrade,
    atMs: number
): ALDeliverySettlement {
    return {
        kind: 'durability-downgrade',
        msgId: admission.msgId,
        traceId: admission.traceId,
        carrier: admission.carrier,
        atMs,
        ...downgrade
    };
}

/** What ends a leg no fallback continues: the deadline it reached first, or no carrier left to route it. */
function toCarrierAdmissionEndSettlement(
    admission: CarrierAdmission,
    atMs: number
): ALDeliverySettlement | undefined {
    const { msgId, traceId, carrier, verdict } = admission;
    if (admission.fallback === 'expired') {
        return { kind: 'expired', msgId, traceId, carrier, atMs, detail: 'Message deadline elapsed before fallback.' };
    }
    return verdict.kind === 'unroutable'
        ? {
            kind: 'attempts-exhausted',
            msgId,
            traceId,
            carrier,
            atMs,
            reason: verdict.reason,
            detail: verdict.detail
        }
        : undefined;
}

export function wakeQueueBoxEngineIfQueued(
    engine: ApiMiddleware['middleware']['qboxEngine'],
    result: Pick<ALOutboundEnqueueResult, 'verdict'>
): void {
    if (result.verdict.kind === 'admitted' || result.verdict.kind === 'duplicate') {
        engine.wake();
    }
}
