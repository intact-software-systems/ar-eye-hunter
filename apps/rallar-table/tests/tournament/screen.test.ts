import { expect, test } from 'vitest';
import { startTable } from '../game-night/round-table.ts';

test('only a host can feature a board and expose a lobby invitation until the draw locks', async () => {
    const { tournament, display } = await startTable('four-in-a-row');
    const tv = { kind: 'display', key: crypto.randomUUID() };
    const { code } = await display(tv);
    await display({ kind: 'pair', code }, 'organizer');
    await tournament('organizer', 0, { type: 'create', title: 'Televised cup' });
    for (const [index, name] of ['Ari', 'Bo', 'Cal', 'Dee'].entries()) {
        await tournament('organizer', 1 + index, { type: 'add', name, publicName: false });
    }
    const invitation = 'a'.repeat(64);
    const control = { type: 'screen', mode: 'bracket', invitation };
    expect(await tournament('visitor', 5, control)).toMatchObject({ error: expect.any(String) });
    expect(await display(tv)).toMatchObject({ tournament: { mode: 'auto', invitation: null } });
    expect(await tournament('organizer', 5, control)).toMatchObject({ error: null });
    const registration = await display(tv);
    expect(registration).toMatchObject({ tournament: { mode: 'bracket', invitation } });
    expect(JSON.stringify(registration)).not.toContain('Ari');
    expect(JSON.stringify(await tournament('visitor', 0, { type: 'read' }))).not.toContain(invitation);
    await tournament('organizer', 5, { type: 'lock' });
    expect(await display(tv)).toMatchObject({ tournament: { invitation: null } });
    expect(await tournament('organizer', 6, control)).toMatchObject({ error: expect.any(String) });
});
