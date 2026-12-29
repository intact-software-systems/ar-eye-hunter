import { expect, it } from 'vitest';

import { readHubCatalog } from '../../../apps/rallar-hub/read-hub-catalog.ts';
import { readWebTargets } from '../../../scripts/public-apps/read-web-targets.ts';

it('accounts for deployed apps and keeps unclassified and private surfaces out of the catalogue', () => {
    const targets = [...readWebTargets(), { app: 'new-game', worker: 'new-game' }, { app: 'rallar-black-box', worker: 'console' }];
    const { entries, unclassified } = readHubCatalog(targets, [], true);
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
    expect(() => readHubCatalog(targets, [], true)).toThrow(/ar-eye-hunter-v1/);
    expect(readHubCatalog(targets, ['ar-eye-hunter-v1'], true).entries.map((app) => app.key)).toEqual(['fjordfall']);
});

it('withdraws Table at its owner independently of a directory-only exclusion', () => {
    const table = { app: 'rallar-table', worker: 'rallar-table' };
    expect(readHubCatalog([table], [], false).entries).toEqual([]);
    expect(readHubCatalog([table], ['rallar-table'], true).entries).toEqual([]);
    expect(readHubCatalog([table], [], true).entries[0]).not.toHaveProperty('howItWorks');
});
