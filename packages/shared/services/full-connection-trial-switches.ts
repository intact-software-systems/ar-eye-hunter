/**
 * TRIAL ONLY (D1483), never for `main`: the one place that turns the ways of the full connection trial on, so that all
 * of them run from one commit. Nothing set is today's behaviour. It is no configuration and no public option.
 */
export interface FullConnectionTrialServerSwitches {
    readonly limitsLiveValues: boolean;
    readonly holdsSecondCopies: boolean;
}

interface FullConnectionTrialGlobals {
    readonly process?: { readonly env?: Readonly<Record<string, string | undefined>>; };
    readonly __trial?: { readonly noSecondCopy?: boolean; };
}

const globals = globalThis as typeof globalThis & FullConnectionTrialGlobals;

export function readFullConnectionTrialServerSwitches(): FullConnectionTrialServerSwitches {
    const environment = globals.process?.env;
    return {
        limitsLiveValues: environment?.TRIAL_SERVER_LIVE_LIMIT === '1',
        holdsSecondCopies: environment?.TRIAL_NO_SECOND_COPY === '1'
    };
}

export function isPageSecondCopyHeldByTrial(): boolean {
    return globals.__trial?.noSecondCopy === true;
}
