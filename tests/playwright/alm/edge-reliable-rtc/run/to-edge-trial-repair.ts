import type { EdgeTrialRepairInput } from '../edge-trial-contract.ts';

/** The options of the arm `ends-and-server` beside `--ack-timeout` and `--resends`. `off` takes a rule out. */
export const EDGE_TRIAL_REPAIR_OPTIONS = {
    'min-wait': { type: 'string', default: '1000' },
    'max-wait': { type: 'string', default: '8000' },
    'refused-retry': { type: 'string', default: '250' },
    /** As long as today's way takes to hand over. */
    'hand-over': { type: 'string', default: '8000' }
} as const;

export function toEdgeTrialRepair(
    values: Readonly<Record<keyof typeof EDGE_TRIAL_REPAIR_OPTIONS, string>>
): EdgeTrialRepairInput {
    return {
        minWaitMs: Number(values['min-wait']),
        maxWaitMs: Number(values['max-wait']),
        refusedRetryMs: toOptionalMs(values['refused-retry']),
        handOverAfterMs: toOptionalMs(values['hand-over'])
    };
}

function toOptionalMs(value: string): number | undefined {
    return value === 'off' ? undefined : Number(value);
}
