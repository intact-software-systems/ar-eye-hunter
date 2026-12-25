import type { Page } from '@playwright/test';

import { EDGE_TRIAL_GLOBAL, type EdgeTrialPage } from '../edge-trial-contract.ts';

export async function evaluateTrialPage<TKey extends keyof EdgeTrialPage>(
    page: Page,
    operation: TKey,
    ...input: Parameters<EdgeTrialPage[TKey]>
): Promise<Awaited<ReturnType<EdgeTrialPage[TKey]>>> {
    return await page.evaluate(async ({ key, name, args }) => {
        const trialPage = Reflect.get(globalThis, key);
        return await trialPage[name](...args);
    }, { key: EDGE_TRIAL_GLOBAL, name: operation as string, args: [...input] });
}
