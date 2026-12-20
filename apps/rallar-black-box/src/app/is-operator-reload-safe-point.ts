import type { RallarBlackBoxControlConnectionState } from '@shared-test/rallar-bb-test/control-client.ts';

import type { RallarBlackBoxRuntimeStore } from '../runtime-store.ts';

export interface OperatorReloadSafePointInput {
    /** A sign-in, sign-out or agent ticket is in flight. */
    readonly authBusy: boolean;
    /** The page's runtime bootstraps, configures or runs a recipe. */
    readonly runtimeBusy: boolean;
    /** A finished run or command stays on screen, its results held in memory only. */
    readonly runState: RallarBlackBoxRuntimeStore.RunState;
    /** The page's runtime still holds the Rallar connection a command opened. */
    readonly connected: boolean;
    /** The page's control connection: anything but `idle` made it an agent of a run. */
    readonly controlState: RallarBlackBoxControlConnectionState;
}

/**
 * The operator page may reload while nothing is in flight, no command's connection is held and no run's results are
 * shown (D1116 Q6). A page that ever joined a run as an agent never reloads by itself: it holds the run's progress in
 * memory and records the signal in the run's evidence instead.
 */
export function isOperatorReloadSafePoint(input: OperatorReloadSafePointInput): boolean {
    const { runState } = input;
    return !input.authBusy && !input.runtimeBusy && !input.connected &&
        (runState === 'waiting' || runState === 'reset') && input.controlState === 'idle';
}
