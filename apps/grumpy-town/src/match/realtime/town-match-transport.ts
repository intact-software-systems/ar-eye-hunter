import type { RallarMessageHandle, RallarTypedMessageChannel } from '@shared-web/browser/rallar-core.ts';
import {
    sendRoomRealtimeAndWs,
    sendRoomRealtimeWithWsTopUp,
    type RallarRoomRealtimeJsonChannel
} from '@shared-web/browser/rallar-realtime.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import {
    isALDeliveryAdmitted,
    isALDeliveryTerminal,
    type ALDeliveryLifecycle
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { computeCadenceBoundaryAtMs, isCadenceDue } from '@shared/resilience/timing/cadence.ts';

import { TOWN_AGREEMENT_TTL_MS } from '../agreement/town-match-recovery-window.ts';
import { decodeTownMatchFrame, type TownMatchFrame } from '../match-protocol.ts';

/**
 * The receiver judges expiry by the latest server time its own clock allows, so what that clock does not know (about its
 * round trip, at most 1 s) comes out of this lifetime. The sender's own uncertainty does not (D1199).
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

/**
 * Game transport policy: live frames prefer RTC, since the next one makes up for a lost one. Agreement goes over RTC and
 * WS at once: RTC neither repeats what it loses nor tells that a link is dead, and a slow server can outlast a message.
 * The server stores none of it, since the match repeats an unanswered agreement itself (D1531).
 */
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
            if (frame && !this.lifetime.signal.aborted) {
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
            wsReliability: 'fast',
            signal: this.lifetime.signal
        });
        if (this.lifetime.signal.aborted) {
            return;
        }
        this.liveSend = sent.wsPeerIds.length === 0 ? 'rtc' : sent.rtcPeerIds.length > 0 ? 'mixed' : 'ws';
        this.lastLiveWsAtMs = this.liveSend === 'rtc' ? undefined : now;
        if (sent.ws && isRefused(sent.ws.lifecycle())) {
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

    /**
     * Repeat a lost agreement at most once a second per peer; failed admissions can retry immediately. Receivers take
     * an agreement message that reaches them twice, or late, only once.
     */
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
            const handle = await sendRoomRealtimeAndWs(this.dependencies, {
                payload: wire,
                recipientPeerIds: [...reserved.values()],
                rtcKey: JSON.stringify([frame.roomRef, frame.matchId, frame.epoch, frame.action.kind, ...decision]),
                rtcMaxAgeMs: TOWN_AGREEMENT_TTL_MS,
                wsTtlMs: TOWN_AGREEMENT_TTL_MS,
                wsReliability: 'fast',
                signal: this.lifetime.signal
            });
            if (handle) {
                await this.awaitAgreementAdmission(handle, release);
            }
        }
        catch (error) {
            release();
            throw error;
        }
    }

    /** Admission can arrive after the send returns. The host keeps ticking while it settles. */
    private async awaitAgreementAdmission(handle: RallarMessageHandle, release: () => void): Promise<void> {
        const delivery = handle.lifecycle();
        if (isRefused(delivery)) {
            throw new Error('Match traffic could not reach Rallar. Waiting to reconnect.');
        }
        if (isALDeliveryTerminal(delivery) || isALDeliveryAdmitted(delivery)) {
            return;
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
}

/** A closed socket is no refusal: it opens again by itself, and until then the copy is lost like any other (D1531). */
function isRefused(delivery: ALDeliveryLifecycle): boolean {
    return isALDeliveryTerminal(delivery) && !isALDeliveryAdmitted(delivery) &&
        delivery.evidence.failure?.kind !== 'unroutable';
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
