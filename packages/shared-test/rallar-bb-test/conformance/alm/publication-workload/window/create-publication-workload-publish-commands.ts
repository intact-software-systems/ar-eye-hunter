import type { RallarBlackBoxDistributedGroupRef } from '../../../../distributed-run.ts';
import type {
    RallarBlackBoxTestLoopCommand,
    RallarBlackBoxTestMessagesSendCommand,
    RallarBlackBoxTestParallelCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { computePublicationWorkloadFrameCount } from '../compute-publication-workload-plan.ts';
import {
    PUBLICATION_WORKLOAD_COMMAND_TYPE_ID,
    PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
    toPublicationWorkloadPayload
} from '../to-publication-workload-payload.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';
import { toPublicationWorkloadTopicId } from '../validate-publication-workload-topic.ts';
import type { PublicationWorkloadObservedWindow } from './validate-publication-workload-window.ts';

export interface PublicationWorkloadPublishInput {
    readonly parameters: PublicationWorkloadParameters;
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** The publisher's, which its connection carries too. */
    readonly commandPrefix: string;
    /** Names the publisher's clock reading, on a point whose stamps are on the API's clock. */
    readonly clockReference: Readonly<{ clockFrom?: string; }>;
}

/** One stream of a publisher: its loop's id, its pace, its one send, and how the loop ends. */
interface PublishLoopInput {
    readonly name: string;
    readonly intervalMs: number;
    readonly send: RallarBlackBoxTestMessagesSendCommand;
    readonly end: Readonly<{ durationMs?: number; timeoutMs: number; }>;
}

/** A live send names its stream. Every publisher names this one: a stream's key holds its sender, so each has its own. */
const STREAM_RESOURCE_ID = 'publication-workload';
/**
 * A loop pauses one interval after each send returns, so the sends' own durations stretch its window. A loop still
 * running at twice its window has sent at under half the configured rate, and ends there instead of holding the cohort.
 */
const LOOP_TIMEOUT_WINDOWS = 2;

/** A gated window's one loop of live frames: it ends at its last frame, and fails its publisher at its timeout. */
export function createPublicationWorkloadFramesLoop(
    input: PublicationWorkloadPublishInput
): RallarBlackBoxTestLoopCommand {
    return createPublishLoop(input, {
        name: 'frames',
        intervalMs: input.parameters.publishIntervalMs,
        send: createLiveSend(input),
        end: { timeoutMs: LOOP_TIMEOUT_WINDOWS * input.parameters.windowMs }
    });
}

/**
 * An observed window's two loops at once, each in a group of its own. Both end by the clock at `windowMs`, or before
 * it at their last send, however few sends a bad network let through. A loop reads its duration between iterations
 * only, so its timeout also holds the send and the pause under way when the window ends: it cuts neither short. A page
 * that stalled past that timeout fails its loop, not the block, which goes on past a failed loop and has another
 * window before its own timeout, the one that would fail the run.
 */
export function createPublicationWorkloadObservedStreams(
    input: PublicationWorkloadPublishInput,
    window: PublicationWorkloadObservedWindow
): RallarBlackBoxTestParallelCommand {
    const { publishIntervalMs, windowMs } = input.parameters;
    const loopTimeoutMs = windowMs + NON_EXPIRING_SEND_TIMEOUT_MS + RESPONSE_MARGIN_MS +
        Math.max(publishIntervalMs, window.commandIntervalMs);
    const end = { durationMs: windowMs, timeoutMs: loopTimeoutMs };
    return {
        kind: 'parallel',
        commandId: `${input.commandPrefix}-streams`,
        maxConcurrency: 2,
        failFast: false,
        continueOnFailure: true,
        timeoutMs: loopTimeoutMs + windowMs,
        groups: [
            {
                groupId: 'live',
                commands: [createPublishLoop(input, {
                    name: 'frames',
                    intervalMs: publishIntervalMs,
                    send: createLiveSend(input),
                    end
                })]
            },
            {
                groupId: 'command',
                commands: [createPublishLoop(input, {
                    name: 'commands',
                    intervalMs: window.commandIntervalMs,
                    send: createCommandSend(input, window),
                    end
                })]
            }
        ]
    };
}

/**
 * One child, so each iteration is one message. No other loop stands above this one: an outer loop would resolve the
 * payload's placeholders with its own position.
 */
function createPublishLoop(
    { parameters, commandPrefix, clockReference }: PublicationWorkloadPublishInput,
    { name, intervalMs, send, end }: PublishLoopInput
): RallarBlackBoxTestLoopCommand {
    return {
        kind: 'loop',
        commandId: `${commandPrefix}-${name}`,
        count: computePublicationWorkloadFrameCount({
            windowMs: parameters.windowMs,
            publishIntervalMs: intervalMs
        }),
        intervalMs,
        continueOnFailure: true,
        ...end,
        ...clockReference,
        commands: [send]
    };
}

/**
 * A send's budget is the harness's own, as a live send of the conformance lane has: the command returns once its value
 * is staged, and a budget of the frame's lifetime would have the harness abort, under a short lifetime, sends the
 * product still publishes.
 */
function createLiveSend(
    { parameters, group, commandPrefix }: PublicationWorkloadPublishInput
): RallarBlackBoxTestMessagesSendCommand {
    return {
        kind: 'messages.send',
        commandId: `${commandPrefix}-send`,
        connection: commandPrefix,
        carrier: parameters.carrier,
        roomRef: { ...group },
        topicId: toPublicationWorkloadTopicId(parameters.topic),
        typeId: PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
        purpose: 'live',
        publication: parameters.publication,
        resourceId: STREAM_RESOURCE_ID,
        ttlMs: parameters.ttlMs,
        payload: toPublicationWorkloadPayload(parameters),
        timeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS
    };
}

/** It states no reliability and no receipt: the product's own for a `command`. No resource, so none replaces another. */
function createCommandSend(
    { parameters, group, commandPrefix }: PublicationWorkloadPublishInput,
    window: PublicationWorkloadObservedWindow
): RallarBlackBoxTestMessagesSendCommand {
    return {
        kind: 'messages.send',
        commandId: `${commandPrefix}-command-send`,
        connection: commandPrefix,
        carrier: parameters.carrier,
        roomRef: { ...group },
        topicId: toPublicationWorkloadTopicId(parameters.topic),
        typeId: PUBLICATION_WORKLOAD_COMMAND_TYPE_ID,
        purpose: 'command',
        ttlMs: window.commandTtlMs,
        payload: toPublicationWorkloadPayload({
            windowMs: parameters.windowMs,
            publishIntervalMs: window.commandIntervalMs,
            payloadBytes: parameters.payloadBytes
        }),
        timeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS
    };
}
