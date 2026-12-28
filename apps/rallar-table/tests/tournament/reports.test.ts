import { expect, test } from 'vitest';

import { startTable } from '../game-night/round-table.ts';

test('the referee fences physical reports by role, attempt and revision', async () => {
    const { tournament } = await startTable();
    const host = 'organizer';
    await tournament(host, 0, { type: 'create', title: 'Friday' });
    await tournament('visitor', 1, { type: 'register', name: 'Ari', publicName: false });
    for (let rev = 2; rev < 5; rev++) {
        await tournament(host, rev, { type: 'add', name: 'Guest', publicName: false });
    }
    await tournament(host, 5, { type: 'lock' });
    const game = { slot: 1, attempt: 1 };
    const call = { type: 'physical', ...game };
    const refused = { error: expect.any(String) };
    expect(await tournament('visitor', 6, call)).toMatchObject(refused);
    expect(await tournament(host, 6, call)).toMatchObject({ error: null });
    const vote = { type: 'report', ...game, seat: 0, outcome: 1 };
    expect(await tournament(host, 7, vote)).toMatchObject(refused);
    expect(await tournament('visitor', 7, { ...vote, attempt: 2 })).toMatchObject(refused);
    expect(await tournament('visitor', 7, vote)).toMatchObject({ error: null });
    expect(await tournament('visitor', 8, vote)).toMatchObject({ error: null, view: { revision: 8 } });
    expect(await tournament(host, 8, { ...vote, seat: 1 })).toMatchObject({ error: null });
    const witness = { type: 'witness', ...game };
    expect(await tournament(host, 9, { ...vote, seat: 1 })).toMatchObject({ error: null, view: { revision: 9 } });
    expect(await tournament(host, 8, witness)).toMatchObject(refused);
    expect(await tournament('visitor', 9, witness)).toMatchObject(refused);
    expect(await tournament(host, 9, witness)).toMatchObject({
        view: { cup: { draw: { matches: expect.arrayContaining([expect.objectContaining({ slot: 1, winner: 1, evidence: 'physical' })]) } } }
    });
    expect(await tournament(host, 9, witness)).toMatchObject(refused);
});
