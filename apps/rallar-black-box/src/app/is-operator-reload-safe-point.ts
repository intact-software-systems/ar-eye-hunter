import type { RallarBlackBoxControlConnectionState } from '@shared-test/rallar-bb-test/control-client.ts';

export interface OperatorReloadSafePointInput {
    /** A sign-in, sign-out or agent ticket is in flight. */
    readonly authBusy: boolean;
    /** The page's runtime bootstraps, configures or runs a recipe. */
    readonly runtimeBusy: boolean;
    /** The page's control connection: anything but `idle` made it an agent of a run. */
    readonly controlState: RallarBlackBoxControlConnectionState;
}

/**
 * The operator page may reload while nothing is in flight (D1116 Q6). A page that ever joined a run as an agent never
 * reloads by itself: it holds the run's progress in memory and records the signal in the run's evidence instead.
 */
export function isOperatorReloadSafePoint(input: OperatorReloadSafePointInput): boolean {
    return !input.authBusy && !input.runtimeBusy && input.controlState === 'idle';
}
