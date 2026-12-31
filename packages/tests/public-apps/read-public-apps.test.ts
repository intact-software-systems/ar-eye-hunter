import { expect, it } from 'vitest';

import { readPublicApps, verifyPublicApps } from '../../../scripts/public-apps/read-public-apps.ts';

it('publishes the two approved landing pages without a room or an activity', () => {
    expect(readPublicApps().map((app) => [app.name, app.href])).toEqual([
        ['Rallar Table', 'https://rallar-table.intact-software-systems.workers.dev/'],
        ['Relic Hunters', 'https://relic-hunters-v1.intact-software-systems.workers.dev/']
    ]);
});

it('rejects a second entry for the same app', () => {
    const [table] = readPublicApps();
    expect(() => verifyPublicApps([table, table])).toThrow(/duplicate/);
});

it.each([
    'https://example.org/',
    'https://user:pass@rallar-table.intact-software-systems.workers.dev/',
    'https://rallar-table.intact-software-systems.workers.dev/?join=123',
    'https://rallar-table.intact-software-systems.workers.dev/#invitation',
    'https://relic-hunters-v1.intact-software-systems.workers.dev/'
])('rejects a substituted Table destination %s', (href) => {
    const [table] = readPublicApps();
    expect(() => verifyPublicApps([{ ...table, href }])).toThrow(/destination/);
});
