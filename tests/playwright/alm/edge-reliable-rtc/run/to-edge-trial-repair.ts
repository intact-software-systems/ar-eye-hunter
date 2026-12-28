import type { EdgeTrialRepairInput } from '../edge-trial-contract.ts';

/** The options of the arms `ends-and-server` and `ends-asking` beside `--ack-timeout` and `--resends`. `off` takes a rule out. */
export const EDGE_TRIAL_REPAIR_OPTIONS = {
    'min-wait': { type: 'string', default: '1000' },
    'max-wait': { type: 'string', default: '8000' },
    'refused-retry': { type: 'string', default: '250' },
    /** As long as today's way takes to hand over. */
    'hand-over': { type: 'string', default: '8000' },
    /** The rest is of `ends-asking` alone, whose `--gap-wait` comes before `--gap-random`. */
    'slow-confirmation': { type: 'string', default: '2000' },
    'gap-random': { type: 'string', default: '50' },
    'ask-join': { type: 'string', default: '50' }
} as const;

export function toEdgeTrialRepair(
    values: Readonly<Record<keyof typeof EDGE_TRIAL_REPAIR_OPTIONS, string>>
): EdgeTrialRepairInput {
    return {
        minWaitMs: Number(values['min-wait']),
        maxWaitMs: Number(values['max-wait']),
        refusedRetryMs: toOptionalMs(values['refused-retry']),
        handOverAfterMs: toOptionalMs(values['hand-over']),
        asking: {
            slowConfirmationMs: Number(values['slow-confirmation']),
            gapRandomMs: Number(values['gap-random']),
            joinMs: Number(values['ask-join'])
        }
    };
}

function toOptionalMs(value: string): number | undefined {
    return value === 'off' ? undefined : Number(value);
}
