import type { LayoutObservation } from '../distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import { decodePayloadPathValue } from '../wait/wait-event-match.ts';
import { waitForBarrier, type WaitForBarrierInput } from './wait-for-barrier.ts';

export type WaitForLayout = (
    barrierId: string,
    read: () => LayoutObservation,
    deadlineEpochMs: number,
    signal: AbortSignal
) => Promise<LayoutObservation>;

export function createLayoutWait(
    commandId: string,
    ports: Omit<WaitForBarrierInput, 'command' | 'layout'>
): WaitForLayout {
    return async (barrierId, read, deadlineEpochMs, signal) => {
        const cancellationSignal = AbortSignal.any([ports.cancellationSignal, signal]);
        for (let round = 1; ports.now() < deadlineEpochMs; round++) {
            cancellationSignal.throwIfAborted();
            const layout = read();
            const outcome = await waitForBarrier({
                ...ports,
                cancellationSignal,
                cancelRequested: () => cancellationSignal.aborted,
                layout,
                command: {
                    kind: 'barrier',
                    commandId,
                    barrierId: barrierId + '-' + round,
                    // The controller compares participant windows. Each local deadline bounds the entire sequence.
                    timeoutMs: 15000,
                    deadlineEpochMs
                }
            });
            cancellationSignal.throwIfAborted();
            if (outcome.status !== 'ok') {
                throw new Error(outcome.error?.message ?? 'Layout barrier failed.');
            }
            const verdict = decodePayloadPathValue(outcome.value, 'layoutStatus');
            const status = verdict.exists ? verdict.value : undefined;
            if (status === 'ready') {
                return layout;
            }
            if (status !== 'incomplete' && status !== 'diverged') {
                throw new Error('The controller released a barrier without checking layout agreement.');
            }
            await ports.sleep(Math.min(250, Math.max(0, deadlineEpochMs - ports.now())), cancellationSignal);
        }
        throw new Error('The room layout did not converge before the send deadline.');
    };
}
