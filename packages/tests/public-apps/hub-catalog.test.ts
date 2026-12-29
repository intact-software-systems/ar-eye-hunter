import { expect, it } from 'vitest';

import { readHubCatalog, readWebTargets } from '../../../apps/rallar-hub/read-hub-catalog.ts';

it('accounts for deployed apps and keeps unclassified and private surfaces out of the catalogue', () => {
    const targets = [...readWebTargets(), { app: 'new-game', worker: 'new-game' }, { app: 'rallar-black-box', worker: 'console' }];
    const { entries, unclassified } = readHubCatalog(targets, []);
    expect(unclassified).toEqual(['new-game']);
    expect(entries.map((app) => app.key)).toEqual(expect.arrayContaining([
        'rallar-table',
        'relic-hunters-v1',
        'fjordfall',
        'ar-eye-hunter-v1',
        'dropworks',
        'grumpy-town'
    ]));
    expect(JSON.stringify(entries)).not.toMatch(/new-game|black-box|console|rallar-hub/);
});

it('rejects deployment drift by owner but can withdraw the broken destination', () => {
    const targets = [{ app: 'ar-eye-hunter-v1', worker: 'elsewhere' }, { app: 'fjordfall', worker: 'fjordfall' }];
    expect(() => readHubCatalog(targets, [])).toThrow(/ar-eye-hunter-v1/);
    expect(readHubCatalog(targets, ['ar-eye-hunter-v1']).entries.map((app) => app.key)).toEqual(['fjordfall']);
});
