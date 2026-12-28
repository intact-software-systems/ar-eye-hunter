import { expect, test } from 'vitest';

import { startTable } from '../game-night/round-table.ts';

test('only the host can choose a mixed round robin and each match uses its published game', async () => {
    const { tournament, station } = await startTable('four-in-a-row');
    const host = 'organizer';
    await tournament(host, 0, { type: 'create', title: 'League' });
    const format = { type: 'format', format: 'round-robin', mixedGames: true };
    expect(await tournament('visitor', 1, format)).toMatchObject({ error: expect.any(String) });
    expect(await tournament(host, 1, format)).toMatchObject({ error: null });
    for (let i = 0; i < 4; i++) {
        await tournament(host, i + 2, { type: 'add', name: 'Guest ' + i, publicName: false });
        if (i === 1) {
            expect(await tournament(host, 4, { type: 'lock' })).toMatchObject({
                error: expect.stringMatching(/three.*players/i),
                view: { preview: null, cup: null }
            });
        }
    }
    const tablet = { kind: 'station', key: crypto.randomUUID() };
    const { code } = await station(tablet);
    await station({ kind: 'pair', station: 1, code }, host);
    expect(await tournament(host, 6, { type: 'lock' })).toMatchObject({ view: { cup: { mixedGames: true, draw: { format: 'round-robin' } } } });
    expect(await tournament(host, 7, { ...format, format: 'knockout' })).toMatchObject({ error: expect.any(String) });
    expect(await tournament(host, 7, { type: 'call', slot: 3, station: 1, attempt: 1 })).toMatchObject({ error: null });
    expect(await station(tablet)).toMatchObject({ assignment: { view: { game: 'checkers' } } });
});
