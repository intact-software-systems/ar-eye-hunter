import type { Page } from '@playwright/test';

import { EDGE_TRIAL_GLOBAL, type EdgeTrialPage } from '../edge-trial-contract.ts';

export async function evaluateTrialPage<TKey extends keyof EdgeTrialPage>(
    page: Page,
    operation: TKey,
    ...input: Parameters<EdgeTrialPage[TKey]>
): Promise<Awaited<ReturnType<EdgeTrialPage[TKey]>>> {
    return await evaluateGlobalObject<Awaited<ReturnType<EdgeTrialPage[TKey]>>>(page, {
        name: EDGE_TRIAL_GLOBAL,
        operation,
        input
    });
}

/** Calls an operation of an object that the page's own script put on its global. */
export async function evaluateGlobalObject<TResult>(page: Page, call: {
    readonly name: string;
    readonly operation: string;
    readonly input: readonly (object | string | number)[];
}): Promise<TResult> {
    return await page.evaluate(
        async ({ name, operation, input }) => await Reflect.get(globalThis, name)[operation](...input),
        { ...call, input: [...call.input] }
    );
}
