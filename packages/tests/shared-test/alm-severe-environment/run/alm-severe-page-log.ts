import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { AlmSevereRunRecord } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/alm-severe-run-record.ts';
import type { AlmSevereRunEvidence } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import {
    createAlmSevereStreamRecipes,
    type AlmSeverePlayerRole
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';
import { decodeAlmSevereRunRecord } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-record.ts';

/** Every time of a log is written as milliseconds from here. */
export const RECORD_STARTS_AT_EPOCH_MS = 1_800_000_000_000;

/** One event of a page: when, on which topic, what the page's runtime stated, and its command where it has one. */
export interface LoggedEvent {
    readonly at: number;
    readonly topic: string;
    readonly payload: ApiJsonObject;
    readonly commandId?: string;
}

export type PageLogs = Readonly<Record<AlmSeverePlayerRole, readonly LoggedEvent[]>>;

const PHASE_LENGTHS = { settledMs: 2000, badMs: 2000, recoveryMs: 2000 };
/** Both publishers' loops were to run this long, which is past the recovery phase. */
const STREAM_WINDOW_MS = 8000;
const LOG_ENDS_AT = 40_000;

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

export function toSendResult(send: LoggedSend, result: ApiJsonObject): LoggedEvent {
    const commandId = `publication-workload-publisher-streams:g1:x:c1:publication-workload-publisher-${send.stream}` +
        `:i${send.iteration}:c1:publication-workload-publisher-send`;
    return {
        at: send.at + 5,
        topic: 'rallar.bb.command.result',
        commandId,
        payload: { kind: 'messages.send', commandId, startedAtEpochMs: at(send.at), ...result }
    };
}

/** A send that was admitted: its result, and the deadline the page states beside it. */
export function toAdmittedSend(send: LoggedSend, msgId: string): readonly LoggedEvent[] {
    const isLive = send.stream === 'frames';
    return [
        {
            at: send.at + 4,
            topic: 'rallar.browser.messages.send_completed',
            payload: { data: { msgId, expiresAtMs: at(send.at + (isLive ? 1000 : 30_000)) } }
        },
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
    return {
        at: ms,
        topic: 'rallar.browser.alm.inbound_diagnostics',
        payload: {
            data: {
                kind: 'admission-outcome',
                msgId,
                typeId: 'room.publication-workload.command.v1',
                outcome: 'not-handled',
                reason: 'duplicate'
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

/** What the harness would hold of a run whose pages logged these events, in the log's order. */
export function toEvidence(logs: PageLogs, change: Partial<AlmSevereRunEvidence> = {}): AlmSevereRunEvidence {
    return {
        phases: {
            settled: { startsAtEpochMs: at(0), endsAtEpochMs: at(2000) },
            bad: { startsAtEpochMs: at(2000), endsAtEpochMs: at(4000) },
            recovery: { startsAtEpochMs: at(4000), endsAtEpochMs: at(6000) }
        },
        networkReturnedAtEpochMs: at(4000),
        agentIds: { publisher: 'publisher', 'joining-publisher': 'joining-publisher', subscriber: 'subscriber' },
        roomReadings: [{ atEpochMs: at(500), answer: Either.ofRight(['session-a', 'session-b', 'session-c']) }],
        eventRows: Object.entries(logs).flatMap(([agentId, logged]) => {
            const events = [...logged, ...toRecipeEnd(agentId, logged.length)];
            return events.map((event, index) => toRow(agentId, event, index + 1));
        }),
        ...change
    };
}

export function decodeEvidence(evidence: AlmSevereRunEvidence): Either<readonly string[], AlmSevereRunRecord> {
    const room = createAlmSevereStreamRecipes({
        group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        carrier: 'ws',
        phaseLengths: PHASE_LENGTHS
    }).fold((issues) => {
        throw new Error(JSON.stringify(issues));
    }, (created) => created);
    return decodeAlmSevereRunRecord({ evidence, room, streamWindowMs: STREAM_WINDOW_MS });
}

function toRow(agentId: string, { at: ms, topic, payload, commandId }: LoggedEvent, ordinal: number): ApiJsonValue {
    return {
        agentId,
        atEpochMs: at(ms),
        value: {
            topic,
            payload,
            ...(commandId === undefined ? {} : { commandId }),
            history: { runtimeId: agentId, generation: 1, ordinal }
        }
    };
}

/** The last two events of a page: its count of the log before it, and its recipe's own end. */
function toRecipeEnd(agentId: string, loggedEvents: number): readonly LoggedEvent[] {
    const toResult = (commandId: string, kind: string, value: ApiJsonObject): LoggedEvent => ({
        at: LOG_ENDS_AT,
        topic: 'rallar.bb.command.result',
        commandId,
        payload: {
            commandId,
            kind,
            status: 'ok',
            ok: true,
            startedAtEpochMs: at(LOG_ENDS_AT),
            endedAtEpochMs: at(LOG_ENDS_AT),
            durationMs: 0,
            value
        }
    });
    return [
        toResult(`publication-workload-${agentId === 'subscriber' ? 'subscriber' : 'publisher'}-stats`, 'stats', {
            eventHistory: {
                runtimeId: agentId,
                generation: 1,
                totalEvents: loggedEvents,
                evictedEvents: 0,
                policy: { mode: 'full' },
                capture: { status: 'continuous', start: { runtimeId: agentId, generation: 1, ordinal: 1 } }
            }
        }),
        toResult('start', 'recipe.run', {
            recipeId: `publication-workload-room-1-${agentId}`,
            invocation: { eventHistory: { mode: 'full' } }
        })
    ];
}
