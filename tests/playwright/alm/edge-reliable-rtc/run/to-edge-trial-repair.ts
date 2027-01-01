import type { EdgeTrialRepairInput } from '../edge-trial-contract.ts';

/** The options of the arms `ends-and-server`, `ends-asking` and `ends-joining` beside `--ack-timeout` and `--resends`, and one of today's. `off` takes a rule out. */
export const EDGE_TRIAL_REPAIR_OPTIONS = {
    /** `500x2`: a wait of 500 ms for each copy, and two resends. */
    'today-receipt': { type: 'string', default: 'as-shipped' },
    'min-wait': { type: 'string', default: '1000' },
    'max-wait': { type: 'string', default: '8000' },
    'refused-retry': { type: 'string', default: '250' },
    /** As long as today's way takes to hand over. */
    'hand-over': { type: 'string', default: '8000' },
    /** After this long since the send no copy goes out again, a refused one neither. */
    'last-try': { type: 'string', default: 'off' },
    /** Of `ends-joining` alone, `on` or `off`. */
    'joining-counts-held': { type: 'string', default: 'off' },
    /** The rest is of `ends-asking` alone, whose `--gap-wait` comes before `--gap-random`. */
    'slow-confirmation': { type: 'string', default: '2000' },
    'gap-random': { type: 'string', default: '50' },
    'ask-join': { type: 'string', default: '50' }
} as const;

export function toEdgeTrialRepair(
    values: Readonly<Record<keyof typeof EDGE_TRIAL_REPAIR_OPTIONS, string>>
): EdgeTrialRepairInput {
    return {
        todayReceipt: toTodayReceipt(values['today-receipt']),
        minWaitMs: Number(values['min-wait']),
        maxWaitMs: Number(values['max-wait']),
        refusedRetryMs: toOptionalMs(values['refused-retry']),
        handOverAfterMs: toOptionalMs(values['hand-over']),
        lastTryAfterMs: toOptionalMs(values['last-try']),
        joiningCountsHeld: values['joining-counts-held'] === 'on',
        asking: {
            slowConfirmationMs: Number(values['slow-confirmation']),
            gapRandomMs: Number(values['gap-random']),
            joinMs: Number(values['ask-join'])
        }
    };
}

function toTodayReceipt(value: string): EdgeTrialRepairInput['todayReceipt'] {
    if (value === 'as-shipped') {
        return undefined;
    }
    const [timeoutMs, maxAttempts] = value.split('x').map(Number);
    return { timeoutMs: timeoutMs!, maxAttempts: maxAttempts! };
}

export function toOptionalMs(value: string): number | undefined {
    return value === 'off' ? undefined : Number(value);
}
