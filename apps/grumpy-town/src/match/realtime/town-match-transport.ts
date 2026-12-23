import type { RallarMessageHandle, RallarTypedMessageChannel } from '@shared-web/browser/rallar-core.ts';
import {
    sendRoomRealtimeWithWsTopUp,
    type RallarRoomRealtimeJsonChannel
} from '@shared-web/browser/rallar-realtime.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isALDeliveryAdmitted, isALDeliveryTerminal } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { computeCadenceBoundaryAtMs, isCadenceDue } from '@shared/resilience/timing/cadence.ts';

import { TOWN_AGREEMENT_TTL_MS } from '../agreement/town-match-recovery-window.ts';
import { decodeTownMatchFrame, type TownMatchFrame } from '../match-protocol.ts';

/**
 * The sender stamps the earliest server time its clock sample allows and the receiver judges expiry by the latest its
 * own sample allows, so the error of each sample (up to its round trip, at most 500 ms) comes out of this lifetime.
 * Receivers still refuse an older sequence and hold a frame for at most 250 ms (D1167).
 */
const LIVE_WS_TTL_MS = 1_000;
/**
 * The server takes about 20 sends a second from one player and drops the rest, whatever they carry. A host's agreement
 * takes 9 to 12 of them and at most 15, so live frames that need WS leave it room (D1237). While any recipient needs
 * WS, the RTC copy goes at this rate too.
 */
const LIVE_WS_CADENCE_MS = 100;

export namespace TownMatchTransport {
    export interface Dependencies {
        readonly timers: Pick<Timers, 'nowMs'>;
        readonly messages: Pick<RallarTypedMessageChannel<string>, 'sendWs' | 'onWs'>;
        readonly realtime: Pick<RallarRoomRealtimeJsonChannel<string>, 'send' | 'on'>;
    }
    export interface Reception {
        readonly frame: TownMatchFrame;
        readonly senderId: string;
        readonly targetRoomRef: GroupRef | undefined;
        readonly transport: 'rtc' | 'ws';
    }
    export type Receiver = (reception: Reception) => Promise<void>;
    /** The carriers the last live frame was given to. */
    export type LiveSend = 'rtc' | 'ws' | 'mixed' | 'none';
}

/** Game transport policy: expiring live frames prefer RTC; agreement always uses WS. */
export class TownMatchTransport {
    private readonly dependencies: TownMatchTransport.Dependencies;
    private readonly subscriptions = new SubscriptionScope();
    private readonly lifetime = new AbortController();
    private readonly retryAfter = new Map<string, number>();
    private liveSend: TownMatchTransport.LiveSend = 'none';
    /** When a live frame last needed WS; undefined while RTC carries them all. */
    private lastLiveWsAtMs: number | undefined;

    constructor(dependencies: TownMatchTransport.Dependencies) {
        this.dependencies = dependencies;
    }

    getLiveSend(): TownMatchTransport.LiveSend {
        return this.liveSend;
    }

    start(receiver: TownMatchTransport.Receiver): void {
        this.subscriptions.add(this.dependencies.messages.onWs(async (payload, message) => {
            const frame = decodeTownMatchFrame(payload).right;
            if (frame && !this.lifetime.signal.aborted) {
                await receiver({
                    frame,
                    senderId: message.senderId,
                    targetRoomRef: readALTargetGroupRef(message.raw),
                    transport: 'ws'
                });
            }
        }));
        this.subscriptions.add(this.dependencies.realtime.on(async (message) => {
            const frame = decodeTownMatchFrame(message.data).right;
            if (
                frame && !this.lifetime.signal.aborted &&
                (frame.action.kind === 'controls' || frame.action.kind === 'poses')
            ) {
                await receiver({ frame, senderId: message.peerId, targetRoomRef: frame.roomRef, transport: 'rtc' });
            }
        }));
    }

    async write(frame: TownMatchFrame, recipientPeerIds: readonly string[]): Promise<void> {
        if (this.lifetime.signal.aborted || recipientPeerIds.length === 0) {
            return;
        }
        const wire = JSON.stringify(frame);
        if (frame.action.kind !== 'controls' && frame.action.kind !== 'poses') {
            await this.writeAgreement(frame, wire, recipientPeerIds);
            return;
        }
        const now = this.dependencies.timers.nowMs();
        if (!this.isLiveFrameDue(now)) {
            return;
        }
        // The receiver deduplicates a frame that reaches it over both carriers.
        const sent = await sendRoomRealtimeWithWsTopUp(this.dependencies, {
            payload: wire,
            recipientPeerIds,
            rtcKey: JSON.stringify([frame.roomRef, frame.epoch, frame.matchId, frame.action.kind]),
            rtcMaxAgeMs: 100,
            wsTtlMs: LIVE_WS_TTL_MS,
            signal: this.lifetime.signal
        });
        if (this.lifetime.signal.aborted) {
            return;
        }
        this.liveSend = sent.wsPeerIds.length === 0 ? 'rtc' : sent.rtcPeerIds.length > 0 ? 'mixed' : 'ws';
        this.lastLiveWsAtMs = this.liveSend === 'rtc' ? undefined : now;
        const delivery = sent.ws?.lifecycle();
        if (delivery?.state === 'failed' || delivery?.state === 'rejected') {
            throw new Error('Match traffic could not reach Rallar. Waiting to reconnect.');
        }
    }

    stop(): void {
        this.retryAfter.clear();
        this.lifetime.abort();
        this.subscriptions.unsubscribe();
    }

    private isLiveFrameDue(nowMs: number): boolean {
        const lastAtMs = this.lastLiveWsAtMs;
        return lastAtMs === undefined || isCadenceDue({
            boundaryAtMs: computeCadenceBoundaryAtMs({ lastAtMs, cadenceMs: LIVE_WS_CADENCE_MS }),
            cadenceMs: LIVE_WS_CADENCE_MS,
            nowMs
        });
    }

    /** Repeat a lost agreement at most once a second per peer; failed admissions can retry immediately. */
    private async writeAgreement(frame: TownMatchFrame, wire: string, recipients: readonly string[]): Promise<void> {
        const now = this.dependencies.timers.nowMs();
        for (const [key, deadline] of this.retryAfter) {
            if (deadline <= now) {
                this.retryAfter.delete(key);
            }
        }
        const decision = toAgreementDecision(frame);
        const retryAt = now + 1000;
        const reserved = new Map<string, string>();
        for (const peer of recipients) {
            const key = JSON.stringify([peer, frame.matchId, frame.epoch, frame.action.kind, ...decision]);
            if (!this.retryAfter.has(key)) {
                this.retryAfter.set(key, retryAt);
                reserved.set(key, peer);
            }
        }
        if (reserved.size === 0) {
            return;
        }
        const release = () => {
            for (const key of reserved.keys()) {
                // A slow admission can settle after a newer retry has reserved the same peer.
                if (this.retryAfter.get(key) === retryAt) {
                    this.retryAfter.delete(key);
                }
            }
        };
        try {
            await this.awaitAgreementAdmission(await this.sendAgreement(wire, [...reserved.values()]), release);
        }
        catch (error) {
            release();
            throw error;
        }
    }

    /** Admission can arrive after `sendWs` returns. The host keeps ticking while it settles. */
    private async awaitAgreementAdmission(handle: RallarMessageHandle, release: () => void): Promise<void> {
        const delivery = handle.lifecycle();
        if (isALDeliveryAdmitted(delivery)) {
            return;
        }
        if (isALDeliveryTerminal(delivery)) {
            throw new Error('Match traffic could not reach Rallar. Waiting to reconnect.');
        }
        void handle.wait({
            until: ['accepted', 'queued', 'transport-accepted', 'acknowledged'],
            timeoutMs: 2000,
            signal: this.lifetime.signal
        }).then((outcome) => {
            if (!isALDeliveryAdmitted(outcome.lifecycle)) {
                release();
            }
        }, release);
    }

    private sendAgreement(wire: string, recipientPeerIds: readonly string[]): Promise<RallarMessageHandle> {
        return this.dependencies.messages.sendWs(wire, {
            recipientPeerIds,
            ttlMs: TOWN_AGREEMENT_TTL_MS,
            reliability: 'best-effort',
            ack: 'none'
        });
    }
}

/** ACK, commit and recovery envelopes carry new send sequences even when they name the same checkpoint. */
function toAgreementDecision(frame: TownMatchFrame): readonly (string | number)[] {
    const action = frame.action;
    const decision: (string | number)[] = 'proposalSequence' in action
        ? [action.proposalSequence, action.digest]
        : [frame.sequence];
    if (action.kind === 'recover') {
        decision.push(action.checkpointEpoch, Number(action.committed));
    }
    return decision;
}
