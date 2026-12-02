import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { FRAME_TYPE_ID } from './publication-workload-test-point.ts';

export interface ArrivalRowInput {
    readonly agentId: string;
    readonly senderId: string;
    readonly seq: number;
    /** A string stands for a stamp the loop left unresolved. */
    readonly sentAtEpochMs: number | string;
    readonly atEpochMs: number;
    /** The page's carrier for the copy; `rtc` unless named. */
    readonly carrier?: 'ws' | 'rtc';
    readonly typeId?: string;
}

/**
 * A row of the recorder's `events.jsonl` for one frame copy a subscriber's page logged, field for field as a run of the
 * `one-room` point wrote it: the recorder's envelope, the page's event under `value`, the message under `payload.data`.
 */
export function toArrivalRow(input: ArrivalRowInput): ApiJsonObject {
    const typeId = input.typeId ?? FRAME_TYPE_ID;
    const overWs = input.carrier === 'ws';
    const roomRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'hetzner-headless-room' };
    const eventId = `event-${input.atEpochMs}-${input.seq}`;
    return {
        kind: 'rtc-diagnostic',
        name: eventId,
        status: 'event',
        transport: 'control',
        action: 'unknown',
        agentId: input.agentId,
        connection: input.agentId,
        atEpochMs: input.atEpochMs,
        value: {
            topic: overWs ? 'rallar.browser.ws.message' : 'rallar.browser.messages.rtc.message',
            connection: 'publication-workload-subscriber',
            actor: 'user--URgfsWhaaglIT3Wcnvuqlp6',
            transport: overWs ? 'ws' : 'messages.rtc',
            kind: 'message',
            severity: 'info',
            payload: {
                roomId: 'hetzner-headless-room',
                roomRef,
                scope: { applicationId: 'rallar-server', workspaceId: 'default' },
                applicationId: 'rallar-server',
                workspaceId: 'default',
                peerId: 'session-aOdwehJmOTjHbydpxlxM9CkF',
                remotePeerId: input.senderId,
                senderId: input.senderId,
                typeId,
                topicId: 'room.publication-workload',
                contextId: 'hetzner-headless-room',
                resourceId: 'publication-workload',
                data: {
                    msgId: `msg-${input.senderId}-${input.seq}`,
                    typeId,
                    rosterVersion: 3,
                    topicId: 'room.publication-workload',
                    transport: overWs ? 'ws' : 'rtc',
                    payload: { seq: input.seq, sentAtEpochMs: input.sentAtEpochMs, pad: 'x' },
                    traceId: `trace-${input.seq}`,
                    corrId: `msg-${input.senderId}-${input.seq}`
                }
            },
            eventId,
            atEpochMs: input.atEpochMs,
            history: { runtimeId: 'ff97d681-7376-421a-8e2d-b038f1904fc5', generation: 1, ordinal: input.seq }
        }
    };
}

/** `count` copies of frames 1 onward from `senderId`, each sent 500 ms after the last and logged 20 ms after its send. */
export function toArrivalRows(agentId: string, senderId: string, count: number): readonly ApiJsonObject[] {
    return Array.from({ length: count }, (_, index) => {
        const sentAtEpochMs = 1_800_000_000_000 + index * 500;
        return toArrivalRow({ agentId, senderId, seq: index + 1, sentAtEpochMs, atEpochMs: sentAtEpochMs + 20 });
    });
}
