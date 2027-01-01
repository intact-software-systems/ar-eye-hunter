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
 * The receiver judges expiry by the latest server time its own clock allows, so what that clock does not know (about its
 * round trip, at most 1 s) comes out of this lifetime. The sender's own uncertainty does not (D1199).
 * Receivers still refuse an older sequence and hold a frame for at most 250 ms (D1167).
 */
const LIVE_WS_TTL_MS = 1_000;
/**
 * The server takes about 20 sends a second from one player and drops the rest, whatever they carry. A host's agreement
 * without RTC takes 9 to 12 of them and at most 15, so live frames that need WS leave it room (D1237). While any recipient
 * needs WS, the RTC copy goes at this rate too.
 */
const LIVE_WS_CADENCE_MS = 100;
/** One agreement message goes to one peer no sooner again. */
const AGREEMENT_REPEAT_MS = 1_000;
/** A page too busy to repeat an agreement message in time still knows for this long that it sent it before. */
const AGREEMENT_REPEAT_KNOWN_MS = 5_000;
/** Connected players repeat their agreement about once a second even in a quiet lobby, so a longer silence is a dead link. */
const RTC_SILENCE_MS = 2_000;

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
 * Game transport policy: every frame goes over RTC, and over WS to the recipients RTC does not take it for. RTC neither
 * repeats what the network loses nor tells that a link is dead, so an agreement message goes over both when it is due
 * again and to a peer not heard over RTC lately.
 */
export class TownMatchTransport {
    private readonly dependencies: TownMatchTransport.Dependencies;
    private readonly subscriptions = new SubscriptionScope();
    private readonly lifetime = new AbortController();
    /** From when each agreement message may go to each peer again. */
    private readonly repeatAtMs = new Map<string, number>();
    private readonly heardOverRtcAtMs = new Map<string, number>();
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
                this.heardOverRtcAtMs.set(message.peerId, this.dependencies.timers.nowMs());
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
        this.repeatAtMs.clear();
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

    /** Receivers take an agreement message that reaches them twice, or late, only once. */
    private async writeAgreement(frame: TownMatchFrame, wire: string, recipients: readonly string[]): Promise<void> {
        const now = this.dependencies.timers.nowMs();
        this.forgetOldAgreements(now);
        const decision = [frame.matchId, frame.epoch, frame.action.kind, ...toAgreementDecision(frame)];
        const toKey = (peerId: string) => JSON.stringify([peerId, ...decision]);
        const due = recipients.filter((peerId) => (this.repeatAtMs.get(toKey(peerId)) ?? now) <= now);
        if (due.length === 0) {
            return;
        }
        const overBoth = due.filter((peerId) =>
            this.repeatAtMs.has(toKey(peerId)) ||
            now - (this.heardOverRtcAtMs.get(peerId) ?? -Infinity) > RTC_SILENCE_MS
        );
        const repeatAt = now + AGREEMENT_REPEAT_MS;
        due.forEach((peerId) => this.repeatAtMs.set(toKey(peerId), repeatAt));
        const release = (peerIds: readonly string[]) => {
            // A slow admission can settle after a newer send has reserved the same peer.
            for (const key of peerIds.map(toKey).filter((key) => this.repeatAtMs.get(key) === repeatAt)) {
                this.repeatAtMs.delete(key);
            }
        };
        const channels = { messages: this.dependencies.messages, realtime: this.leaveToWs(overBoth) };
        const sent = await sendRoomRealtimeWithWsTopUp(channels, {
            payload: wire,
            recipientPeerIds: due,
            rtcKey: JSON.stringify([frame.roomRef, ...decision]),
            rtcMaxAgeMs: TOWN_AGREEMENT_TTL_MS,
            wsTtlMs: TOWN_AGREEMENT_TTL_MS,
            signal: this.lifetime.signal
        }).catch((error) => {
            release(due);
            throw error;
        });
        if (sent.ws) {
            this.followAdmission(sent.ws, () => release(sent.wsPeerIds));
        }
    }

    /** RTC still offers the message to these peers, but what their lane accepts does not count, so the one WS copy names them too. */
    private leaveToWs(peerIds: readonly string[]): Pick<TownMatchTransport.Dependencies['realtime'], 'send'> {
        return {
            send: async (payload, options) => {
                const sent = await this.dependencies.realtime.send(payload, options);
                return { ...sent, results: sent.results.filter((result) => !peerIds.includes(result.peerId)) };
            }
        };
    }

    /** Admission can arrive after the send returns. The host keeps ticking while it settles. */
    private followAdmission(handle: RallarMessageHandle, release: () => void): void {
        const delivery = handle.lifecycle();
        if (isALDeliveryAdmitted(delivery)) {
            return;
        }
        if (isALDeliveryTerminal(delivery)) {
            release();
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

    private forgetOldAgreements(nowMs: number): void {
        for (const [key, repeatAtMs] of this.repeatAtMs) {
            if (repeatAtMs + AGREEMENT_REPEAT_KNOWN_MS <= nowMs) {
                this.repeatAtMs.delete(key);
            }
        }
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
