import type {
    RallarMessageHandle,
    RallarTypedMessageChannel
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { validateMessageLifetimeNotZero } from '@shared-web/browser/messages/send-validation/validate-deliverable-settings.ts';
import type { RallarRoomRealtimeJsonChannel } from '@shared-web/browser/rallar-realtime-facade.ts';
import { isAcceptedRealtimeSendResult } from '@shared-web/browser/realtime/browser-realtime-send-runtime.ts';
import type { ALReliability } from '@shared/al-contracts/al-contract.ts';
import { throwRallarValidation } from '@shared/api/rallar-validation.ts';

/** Two handles of one room: its realtime channel and a message channel on the same room. */
export interface RallarRoomRealtimeTopUpChannels<T> {
    readonly realtime: Pick<RallarRoomRealtimeJsonChannel<T>, 'send'>;
    readonly messages: Pick<RallarTypedMessageChannel<T>, 'sendWs'>;
}

export interface RallarRoomRealtimeTopUpInput<T> {
    readonly payload: T;
    /** The room sessions that must receive the payload; only they can get a WS copy. */
    readonly recipientPeerIds: readonly string[];
    /** The RTC copy's latest-value key in each lane's send buffer. */
    readonly rtcKey: string;
    readonly rtcMaxAgeMs: number;
    readonly wsTtlMs: number;
    /** `fast` is stored nowhere and goes once; the message channel's topic must allow it, and a live channel takes none. */
    readonly wsReliability: Extract<ALReliability, 'best-effort' | 'fast'>;
    /** Once aborted, no further copy starts. */
    readonly signal: AbortSignal;
}

export interface RallarRoomRealtimeTopUpResult {
    /** Recipients whose RTC lane accepted the payload: a local send result, not a delivery receipt. */
    readonly rtcPeerIds: readonly string[];
    /** Recipients the WS copy addresses. */
    readonly wsPeerIds: readonly string[];
    /** The WS copy's handle; undefined when no WS copy was sent. */
    readonly ws: RallarMessageHandle | undefined;
}

/**
 * Sends a short-lived payload once over the room's realtime channel, which cannot target peers and so offers it to
 * every ready room peer, then one unreceipted WS copy, scoped to the room, to the named recipients whose lane did
 * not accept it. A channel's `rtc-with-ws-fallback` hands a whole message to WS or none of it, and an unreceipted
 * send never falls back, so without this top-up a recipient RTC misses gets nothing. A WS lifetime of 0 is refused
 * before either copy goes out.
 */
export async function sendRoomRealtimeWithWsTopUp<T>(
    channels: RallarRoomRealtimeTopUpChannels<T>,
    input: RallarRoomRealtimeTopUpInput<T>
): Promise<RallarRoomRealtimeTopUpResult> {
    throwIfWsCopyExpiresAtOnce(input);
    const recipients = [...new Set(input.recipientPeerIds)];
    if (recipients.length === 0 || input.signal.aborted) {
        return { rtcPeerIds: [], wsPeerIds: [], ws: undefined };
    }
    const accepted = await writeRtcCopy(channels.realtime, input);
    const rtcPeerIds = recipients.filter((peerId) => accepted.has(peerId));
    const missing = recipients.filter((peerId) => !accepted.has(peerId));
    if (missing.length === 0 || input.signal.aborted) {
        return { rtcPeerIds, wsPeerIds: [], ws: undefined };
    }
    const ws = await writeWsCopy(channels.messages, input, missing);
    return { rtcPeerIds, wsPeerIds: missing, ws };
}

/**
 * Sends a short-lived payload over both carriers at once: over the room's realtime channel, as the top-up does, and as
 * one unreceipted WS copy to every named recipient. A lane can accept what never arrives, so a payload that must reach
 * its recipients through a dead link or a slow server waits for neither carrier. Answers the WS copy's handle, or
 * undefined without a recipient or once aborted; a failed RTC send is no failure. Receivers deduplicate.
 */
export async function sendRoomRealtimeAndWs<T>(
    channels: RallarRoomRealtimeTopUpChannels<T>,
    input: RallarRoomRealtimeTopUpInput<T>
): Promise<RallarMessageHandle | undefined> {
    throwIfWsCopyExpiresAtOnce(input);
    const recipients = [...new Set(input.recipientPeerIds)];
    if (recipients.length === 0 || input.signal.aborted) {
        return undefined;
    }
    void writeRtcCopy(channels.realtime, input);
    return await writeWsCopy(channels.messages, input, recipients);
}

function throwIfWsCopyExpiresAtOnce<T>(input: RallarRoomRealtimeTopUpInput<T>): void {
    const issues = validateMessageLifetimeNotZero(input.wsTtlMs, '$.wsTtlMs');
    if (issues.length > 0) {
        throwRallarValidation(issues);
    }
}

async function writeWsCopy<T>(
    messages: RallarRoomRealtimeTopUpChannels<T>['messages'],
    input: RallarRoomRealtimeTopUpInput<T>,
    recipientPeerIds: readonly string[]
): Promise<RallarMessageHandle> {
    return await messages.sendWs(input.payload, {
        scope: 'room',
        recipientPeerIds,
        ttlMs: input.wsTtlMs,
        reliability: input.wsReliability,
        ack: 'none'
    });
}

/** The peers whose lane accepted the RTC copy; none after a failed RTC send. */
async function writeRtcCopy<T>(
    realtime: RallarRoomRealtimeTopUpChannels<T>['realtime'],
    input: RallarRoomRealtimeTopUpInput<T>
): Promise<ReadonlySet<string>> {
    try {
        const sent = await realtime.send(input.payload, {
            key: input.rtcKey,
            maxAgeMs: input.rtcMaxAgeMs,
            // WS carries whoever RTC cannot take now, so the RTC copy waits for no peer and no lane.
            waitForReady: false,
            openTimeoutMs: 0,
            signal: input.signal
        });
        return new Set(sent.results.filter(isAcceptedRealtimeSendResult).map((result) => result.peerId));
    }
    catch {
        return new Set();
    }
}
