import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import type { AlmSeverePlayerRole } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';

/** Every time of a log is written as milliseconds from here. */
const RECORD_STARTS_AT_EPOCH_MS = 1_800_000_000_000;

/** One event of a page: when, on which topic, what the page's runtime stated, and its command where it has one. */
export interface LoggedEvent {
    readonly at: number;
    readonly topic: string;
    readonly payload: ApiJsonObject;
    readonly commandId?: string;
}

export type PageLogs = Readonly<Record<AlmSeverePlayerRole, readonly LoggedEvent[]>>;

export function at(ms: number): number {
    return RECORD_STARTS_AT_EPOCH_MS + ms;
}

export function toLifecycle(ms: number, kind: 'connected' | 'disconnected' | 'open' | 'close', session: string): LoggedEvent {
    const connected = kind === 'connected' || kind === 'open';
    return {
        at: ms,
        topic: 'rallar.browser.ws.lifecycle',
        payload: {
            data: {
                kind,
                status: { sessionId: session, isOpen: connected, connectState: kind === 'disconnected' ? 'idle' : 'connected' },
                ...(kind === 'disconnected' ? { reason: 'server-clock-ended: expired' } : {}),
                ...(kind === 'close' ? { code: 1006 } : {})
            }
        }
    };
}

export function toRejoinStep(ms: number, step: string, data: ApiJsonObject = {}): LoggedEvent {
    return { at: ms, topic: `rallar.browser.rejoin.${step}`, payload: { data } };
}

/** One send of a publisher's loop: its stream's part of the command ids, and its iteration. */
export interface LoggedSend {
    readonly at: number;
    readonly stream: 'frames' | 'commands';
    readonly iteration: number;
}

/** The id of the send's command, which is the handle its page's own events name it by. */
function toSendCommandId({ stream, iteration }: LoggedSend): string {
    return `publication-workload-publisher-streams:g1:x:c1:publication-workload-publisher-${stream}` +
        `:i${iteration}:c1:publication-workload-publisher-send`;
}

/** The result of a send's command, which ended 5 ms after it began unless the test says when. */
export function toSendResult(send: LoggedSend, result: ApiJsonObject, endedAt = send.at + 5): LoggedEvent {
    const commandId = toSendCommandId(send);
    return {
        at: endedAt,
        topic: 'rallar.bb.command.result',
        commandId,
        payload: { kind: 'messages.send', commandId, startedAtEpochMs: at(send.at), ...result }
    };
}

/** The end of the page's own wait for the admission of a send, whose message has the lifetime of its stream. */
export function toSendCompleted(
    ms: number,
    send: LoggedSend,
    { msgId, status }: Readonly<{ msgId: string; status: string; }>
): LoggedEvent {
    const expiresAtMs = at(send.at + (send.stream === 'frames' ? 1000 : 30_000));
    return {
        at: ms,
        topic: 'rallar.browser.messages.send_completed',
        payload: { data: { handleId: toSendCommandId(send), msgId, status, expiresAtMs } }
    };
}

/** What a publisher's page states when its outbound runtime took a message in: a command's commit, or a live one's stage. */
export function toOutboundAdmission(ms: number, msgId: string, stated: 'committed' | 'staged' | 'conflict'): LoggedEvent {
    return {
        at: ms,
        topic: 'rallar.browser.alm.outbound_diagnostics',
        payload: {
            data: stated === 'staged'
                ? { kind: 'publication-staging', msgId, outcome: stated }
                : { kind: 'commit-phases', msgId, commitOutcome: stated }
        }
    };
}

/** A send that was admitted: its result, and the deadline the page states beside it. */
export function toAdmittedSend(send: LoggedSend, msgId: string): readonly LoggedEvent[] {
    const isLive = send.stream === 'frames';
    return [
        toSendCompleted(send.at + 4, send, { msgId, status: isLive ? 'staged' : 'queued' }),
        toSendResult(send, { ok: true, value: { msgId, status: isLive ? 'staged' : 'queued' } })
    ];
}

export function toArrival(
    ms: number,
    message: Readonly<{ msgId: string; seq: number; from: string; kind: 'frame' | 'command'; }>
): LoggedEvent {
    return {
        at: ms,
        topic: 'rallar.browser.ws.message',
        payload: {
            senderId: message.from,
            data: {
                msgId: message.msgId,
                typeId: `room.publication-workload.${message.kind}.v1`,
                payload: { seq: message.seq }
            }
        }
    };
}

export function toRefusedCopy(ms: number, msgId: string): LoggedEvent {
    return toInboundAdmission(ms, msgId, { outcome: 'not-handled', reason: 'duplicate' });
}

/** What a page's inbound admission decided of a message that reached it. */
export function toInboundAdmission(
    ms: number,
    msgId: string,
    decided: Readonly<{ outcome: string; reason: string; }>
): LoggedEvent {
    return {
        at: ms,
        topic: 'rallar.browser.alm.inbound_diagnostics',
        payload: {
            data: {
                kind: 'admission-outcome',
                msgId,
                typeId: 'room.publication-workload.command.v1',
                ...decided
            }
        }
    };
}

export function toWorkBatch(ms: number, effectIds: readonly string[]): LoggedEvent {
    return {
        at: ms,
        topic: 'rallar.browser.alm.outbound_diagnostics',
        payload: {
            data: {
                kind: 'effect-drain',
                claims: effectIds.map((effectId) => ({ effectId, payloadKind: 'send-prepared', outcome: 'completed' }))
            }
        }
    };
}
