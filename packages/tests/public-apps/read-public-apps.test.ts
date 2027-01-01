import { expect, it } from 'vitest';

import { readPublicApps, verifyPublicApps } from '../../../scripts/public-apps/read-public-apps.ts';

it('publishes the two approved landing pages without a room or an activity', () => {
    expect(readPublicApps().map((app) => [app.name, app.href])).toEqual([
        ['Rallar Table', 'https://table.rallar.app/'],
        ['Relic Hunters', 'https://relic.rallar.app/']
    ]);
});

it('rejects a second entry for the same app', () => {
    const [table] = readPublicApps();
    expect(() => verifyPublicApps([table, table])).toThrow(/duplicate/);
});

it.each([
    'https://example.org/',
    'https://user:pass@table.rallar.app/',
    'https://table.rallar.app/?join=123',
    'https://table.rallar.app/#invitation',
    'https://relic.rallar.app/',
    'https://rallar-table.intact-software-systems.workers.dev/'
])('rejects a substituted Table destination %s', (href) => {
    const [table] = readPublicApps();
    expect(() => verifyPublicApps([{ ...table, href }])).toThrow(/destination/);
});
