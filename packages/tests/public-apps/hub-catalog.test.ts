import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

import { readHubCatalog } from '../../../apps/rallar-hub/read-hub-catalog.ts';
import { readWebTargets } from '../../../scripts/public-apps/read-web-targets.ts';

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

it('keeps game deployments private until each destination is approved', () => {
    const targets = ['rallar-game-night', 'rallar-cards', 'rallar-party', 'rallar-arena'].map((app) => ({ app, worker: app }));
    expect(readHubCatalog(targets, [])).toEqual({ entries: [], unclassified: [] });
});

it('rejects deployment drift by owner but can withdraw the broken destination', () => {
    const targets = [{ app: 'ar-eye-hunter-v1', worker: 'elsewhere' }, { app: 'fjordfall', worker: 'fjordfall' }];
    expect(() => readHubCatalog(targets, [])).toThrow(/ar-eye-hunter-v1/);
    expect(readHubCatalog(targets, ['ar-eye-hunter-v1']).entries.map((app) => app.key)).toEqual(['fjordfall']);
});

it('withdraws Table at its owner independently of a directory-only exclusion', () => {
    const table = { app: 'rallar-table', worker: 'rallar-table' };
    expect(readHubCatalog([table], ['rallar-table']).entries).toEqual([]);
    expect(readHubCatalog([table], []).entries[0]).not.toHaveProperty('howItWorks');
});

it.each([
    [undefined, '/'],
    ['{"published":false}', '/'],
    ['{"published":"true"}', '/'],
    ['{"published":true}', '/join/123'],
    ['{"published":true}', '/?join=123'],
    ['{"published":true}', 'https://example.org/']
])('omits Table for navigation %s and manifest start %s', (navigation, start) => {
    const directory = mkdtempSync(join(tmpdir(), 'table-'));
    try {
        if (navigation) {
            writeFileSync(join(directory, 'public-navigation.json'), navigation);
        }
        mkdirSync(join(directory, 'public'));
        const manifest = { name: 'Table', description: 'Board games', start_url: start };
        writeFileSync(join(directory, 'public/manifest.webmanifest'), JSON.stringify(manifest));
        const table = { app: 'rallar-table', worker: 'rallar-table' };
        const catalog = readHubCatalog([table], [], pathToFileURL(directory + '/'));
        expect(catalog).toEqual({ entries: [], unclassified: [] });
    }
    finally {
        rmSync(directory, { recursive: true, force: true });
    }
});
