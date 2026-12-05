import { toError } from '@shared/resilience/to-error.ts';

import { RtcTopologyDeliveryLeaseLostError } from '../delivery/rtc-topology-delivery-stream-service.ts';
import { RtcTopologyDeliveryCorruptionError } from '../delivery/rtc-topology-delivery-validation.ts';
import type {
    RtcTopologyReplayCursorCasResult,
    RtcTopologyReplayEntryStep,
    RtcTopologyReplayPageResult,
    RtcTopologyReplayPort
} from './rtc-topology-replay-contracts.ts';
import type { RtcTopologyReplayDiagnosticsSink } from './rtc-topology-replay-diagnostics.ts';
import type { RtcTopologyReplayTurnFailureLog } from './rtc-topology-replay-turn-failure-log.ts';

export type RtcTopologyReplayPublisherPageOutcome = 'done' | 'more' | 'failed';

export namespace RtcTopologyReplayPageStep {
    export interface Dependencies {
        readonly consumerStreamId: string;
        readonly repository: Pick<RtcTopologyReplayPort, 'compareAndSetCursor'>;
        readonly entryStep: RtcTopologyReplayEntryStep;
        readonly hydrateGap: (signal: AbortSignal) => Promise<void>;
        readonly failureLog: RtcTopologyReplayTurnFailureLog;
        readonly diagnostics?: RtcTopologyReplayDiagnosticsSink;
    }

    export interface Input {
        readonly result: Extract<RtcTopologyReplayPageResult, Readonly<{ status: 'gap' | 'page'; }>>;
        readonly publisherStreamId: string;
        readonly signal: AbortSignal;
    }
}

export class RtcTopologyReplayPageStep {
    readonly #consumerStreamId: string;
    readonly #repository: Pick<RtcTopologyReplayPort, 'compareAndSetCursor'>;
    readonly #entryStep: RtcTopologyReplayEntryStep;
    readonly #hydrateGap: (signal: AbortSignal) => Promise<void>;
    readonly #failureLog: RtcTopologyReplayTurnFailureLog;
    readonly #diagnostics: RtcTopologyReplayDiagnosticsSink | undefined;

    constructor(dependencies: RtcTopologyReplayPageStep.Dependencies) {
        this.#consumerStreamId = dependencies.consumerStreamId;
        this.#repository = dependencies.repository;
        this.#entryStep = dependencies.entryStep;
        this.#hydrateGap = dependencies.hydrateGap;
        this.#failureLog = dependencies.failureLog;
        this.#diagnostics = dependencies.diagnostics;
    }

    async replay(
        input: RtcTopologyReplayPageStep.Input
    ): Promise<RtcTopologyReplayPublisherPageOutcome> {
        const { result, publisherStreamId, signal } = input;
        if (result.status === 'gap') {
            this.#diagnostics?.({ kind: 'cursor', outcome: 'gap' });
            return await this.#hydrateAndAdvanceGap({
                publisherStreamId,
                expectedSequence: result.cursorSequence,
                capturedHeadSequence: result.capturedHeadSequence,
                signal
            });
        }

        let lastReplayedSequence = result.expectedCursorSequence;
        for (const entry of result.entries) {
            try {
                const replayed = await this.#entryStep.replay(
                    entry,
                    result.databaseNowEpochMs,
                    signal
                );
                if (replayed.status !== 'gap') {
                    this.#diagnostics?.({ kind: 'entry', outcome: replayed.status });
                }
                if (replayed.status === 'send-failed') {
                    await this.#advanceSuccessfulPredecessor({
                        publisherStreamId,
                        expectedSequence: result.expectedCursorSequence,
                        lastReplayedSequence
                    });
                    return 'failed';
                }
                if (replayed.status === 'gap') {
                    return await this.#replayEntryGap({
                        publisherStreamId,
                        expectedSequence: result.expectedCursorSequence,
                        lastReplayedSequence,
                        capturedHeadSequence: result.capturedHeadSequence,
                        signal
                    });
                }
                lastReplayedSequence = entry.sequence;
            }
            catch (error) {
                if (error instanceof RtcTopologyDeliveryLeaseLostError) {
                    throw error;
                }
                if (error instanceof RtcTopologyDeliveryCorruptionError) {
                    this.#diagnostics?.({ kind: 'entry', outcome: 'corrupt' });
                }
                await this.#advanceSuccessfulPredecessor({
                    publisherStreamId,
                    expectedSequence: result.expectedCursorSequence,
                    lastReplayedSequence
                });
                if (!signal.aborted) {
                    this.#failureLog.writeEntryFailure(publisherStreamId, toError(error));
                }
                return 'failed';
            }
        }

        const advanced = await this.#advanceSuccessfulPredecessor({
            publisherStreamId,
            expectedSequence: result.expectedCursorSequence,
            lastReplayedSequence
        });
        if (!advanced) {
            return 'failed';
        }
        return result.hasMore ? 'more' : 'done';
    }

    async #replayEntryGap(
        input: Readonly<{
            publisherStreamId: string;
            expectedSequence: number;
            lastReplayedSequence: number;
            capturedHeadSequence: number;
            signal: AbortSignal;
        }>
    ): Promise<RtcTopologyReplayPublisherPageOutcome> {
        this.#diagnostics?.({ kind: 'cursor', outcome: 'gap' });
        const advanced = await this.#advanceSuccessfulPredecessor(input);
        if (!advanced) {
            return 'failed';
        }
        return await this.#hydrateAndAdvanceGap({
            publisherStreamId: input.publisherStreamId,
            expectedSequence: input.lastReplayedSequence,
            capturedHeadSequence: input.capturedHeadSequence,
            signal: input.signal
        });
    }

    async #hydrateAndAdvanceGap(
        input: Readonly<{
            publisherStreamId: string;
            expectedSequence: number;
            capturedHeadSequence: number;
            signal: AbortSignal;
        }>
    ): Promise<RtcTopologyReplayPublisherPageOutcome> {
        await this.#hydrateGap(input.signal);
        if (input.capturedHeadSequence === input.expectedSequence) {
            return 'done';
        }
        const advanced = await this.#repository.compareAndSetCursor({
            consumerStreamId: this.#consumerStreamId,
            publisherStreamId: input.publisherStreamId,
            expectedSequence: input.expectedSequence,
            nextSequence: input.capturedHeadSequence
        });
        return this.#cursorAdvanced(advanced) ? 'done' : 'failed';
    }

    async #advanceSuccessfulPredecessor(
        input: Readonly<{
            publisherStreamId: string;
            expectedSequence: number;
            lastReplayedSequence: number;
        }>
    ): Promise<boolean> {
        if (input.lastReplayedSequence === input.expectedSequence) {
            return true;
        }
        const advanced = await this.#repository.compareAndSetCursor({
            consumerStreamId: this.#consumerStreamId,
            publisherStreamId: input.publisherStreamId,
            expectedSequence: input.expectedSequence,
            nextSequence: input.lastReplayedSequence
        });
        return this.#cursorAdvanced(advanced);
    }

    #cursorAdvanced(result: RtcTopologyReplayCursorCasResult): boolean {
        if (result.status === 'advanced') {
            this.#diagnostics?.({ kind: 'cursor', outcome: 'advanced' });
            return true;
        }
        if (result.status === 'conflict') {
            this.#diagnostics?.({ kind: 'cursor', outcome: 'conflict' });
            return false;
        }
        this.#diagnostics?.({ kind: 'entry', outcome: 'corrupt' });
        throw new RtcTopologyDeliveryCorruptionError(
            `RTC topology replay consumer ${this.#consumerStreamId} lost a durable cursor`
        );
    }
}
