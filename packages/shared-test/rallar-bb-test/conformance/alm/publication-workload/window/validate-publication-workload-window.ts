import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS } from '../../../../rallar-black-box-test-contracts.ts';
import { decodePositiveInteger } from '../../../../runtime/decode-runtime-result-values.ts';

import { computePublicationWorkloadFrameCount } from '../compute-publication-workload-plan.ts';
import { toPublicationWorkloadIssue } from '../to-publication-workload-issue.ts';
import { computePublicationWorkloadMinimumPayloadBytes } from '../to-publication-workload-payload.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';

/** What a run does with a point's window: hold it to the point's gates, or record it on whatever network it meets. */
export type PublicationWorkloadWindow = PublicationWorkloadGatedWindow | PublicationWorkloadObservedWindow;

/** The live frames alone, as many as the plan counts, and every gate of the point: the window of a point's own run. */
export interface PublicationWorkloadGatedWindow {
    readonly kind: 'gated';
}

/**
 * Each publisher also sends receipted `command` messages beside its live frames, both streams end by the clock at the
 * point's `windowMs`, and no figure of the window fails the run: how much a publisher offered, how much arrived and
 * how old it was are recorded alone.
 */
export interface PublicationWorkloadObservedWindow {
    readonly kind: 'observed';
    readonly commandIntervalMs: number;
    /** Every command's lifetime, which the publisher's drain waits out after its last send. */
    readonly commandTtlMs: number;
}

const PUBLICATION_WORKLOAD_WINDOW_KINDS: readonly string[] = ['gated', 'observed'];

/** The window's issues beside those of its point, which the point's own validator returns: this one takes a valid point. */
export function validatePublicationWorkloadWindow(
    window: PublicationWorkloadWindow,
    parameters: PublicationWorkloadParameters
): readonly RallarValidationIssue[] {
    if (!PUBLICATION_WORKLOAD_WINDOW_KINDS.includes(window.kind)) {
        return [toPublicationWorkloadIssue(
            '$.window',
            'invalid-window',
            `Expected a window of kind ${PUBLICATION_WORKLOAD_WINDOW_KINDS.join(' or ')}.`
        )];
    }
    return window.kind === 'observed'
        ? [
            ...validateCommands(window, parameters),
            ...validateLoopDuration(parameters),
            ...validateObservedPoint(parameters)
        ]
        : [];
}

function validateCommands(
    { commandIntervalMs, commandTtlMs }: PublicationWorkloadObservedWindow,
    parameters: PublicationWorkloadParameters
): readonly RallarValidationIssue[] {
    return [
        ...(decodePositiveInteger(commandIntervalMs) === undefined
            ? [toPublicationWorkloadIssue(
                '$.window.commandIntervalMs',
                'invalid-command-interval-ms',
                'Expected a positive integer of milliseconds.'
            )]
            : validateCommandCount(commandIntervalMs, parameters)),
        ...(decodePositiveInteger(commandTtlMs) === undefined
            ? [toPublicationWorkloadIssue(
                '$.window.commandTtlMs',
                'invalid-command-ttl-ms',
                'Expected a positive integer of milliseconds.'
            )]
            : [])
    ];
}

/**
 * The runtime holds each loop to the limit on expanded commands by itself; a run's results are read back under one such
 * limit for all of them, so the two streams of a publisher share it here.
 */
function validateCommandCount(
    commandIntervalMs: number,
    parameters: PublicationWorkloadParameters
): readonly RallarValidationIssue[] {
    const { windowMs, payloadBytes } = parameters;
    const { maxExpandedCommands } = RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS;
    const frameCount = computePublicationWorkloadFrameCount(parameters);
    const commandCount = decodePositiveInteger(
        computePublicationWorkloadFrameCount({ windowMs, publishIntervalMs: commandIntervalMs })
    );
    if (commandCount === undefined) {
        return [toPublicationWorkloadIssue(
            '$.window.commandIntervalMs',
            'window-not-multiple-of-command-interval',
            `Expected an interval the window of ${windowMs} ms is a multiple of.`
        )];
    }
    if (frameCount + commandCount > maxExpandedCommands) {
        return [toPublicationWorkloadIssue(
            '$.window.commandIntervalMs',
            'send-count-above-limit',
            `Expected at most ${maxExpandedCommands} sends a publisher; the window holds ${frameCount} frames and ` +
                `${commandCount} commands.`
        )];
    }
    const minimumBytes = computePublicationWorkloadMinimumPayloadBytes(commandCount);
    return payloadBytes < minimumBytes
        ? [toPublicationWorkloadIssue(
            '$.payloadBytes',
            'payload-bytes-below-command-template-minimum',
            `Expected at least ${minimumBytes} bytes, a command's payload with no filler at its widest sequence number.`
        )]
        : [];
}

function validateLoopDuration({ windowMs }: PublicationWorkloadParameters): readonly RallarValidationIssue[] {
    const { maxLoopDurationMs } = RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS;
    return windowMs > maxLoopDurationMs
        ? [toPublicationWorkloadIssue(
            '$.windowMs',
            'observed-window-above-loop-duration-limit',
            `Expected at most ${maxLoopDurationMs} ms, the longest a loop may run by the clock.`
        )]
        : [];
}

/**
 * An observed window has one variable, the network its agents meet. A seeded loss and the churn of subscribers are two
 * more, and a granted topic's excluded members are there for their gates.
 */
function validateObservedPoint(
    { loss, churn, topic }: PublicationWorkloadParameters
): readonly RallarValidationIssue[] {
    return [
        ...(loss.kind === 'none' ? [] : [toPublicationWorkloadIssue(
            '$.loss',
            'observed-window-with-loss',
            'Expected no loss of its own in an observed window: the network its agents meet is what it observes.'
        )]),
        ...(churn.kind === 'none' ? [] : [toPublicationWorkloadIssue(
            '$.churn',
            'observed-window-with-churn',
            'Expected no churn in an observed window: a rejoin that fails would end the run.'
        )]),
        ...(topic.kind === 'room' ? [] : [toPublicationWorkloadIssue(
            '$.topic',
            'observed-window-with-granted-topic',
            'Expected the room topic in an observed window: the members a granted topic excludes are there to be gated.'
        )])
    ];
}
