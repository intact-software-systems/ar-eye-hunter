import { afterEach, expect, test, vi } from 'vitest';
import { startTable } from '../game-night/round-table.ts';

afterEach(() => vi.unstubAllEnvs());

test('pilot switches pause registration, pairing and table calls independently without ending play or revocation', async () => {
    const { tournament, station, display } = await startTable();
    const host = 'organizer';
    const create = { type: 'create', title: 'Pilot' };
    const add = { type: 'add', name: 'Guest', publicName: false };
    const declined = { error: expect.any(String) };
    vi.stubEnv('TABLE_REGISTRATION', 'false');
    expect(await tournament(host, 0, create)).toMatchObject(declined);
    vi.stubEnv('TABLE_REGISTRATION', 'true');
    await tournament(host, 0, create);
    for (let revision = 1; revision <= 4; revision++) {
        await tournament(host, revision, add);
    }
    vi.stubEnv('TABLE_REGISTRATION', 'false');
    expect(await tournament(host, 5, add)).toMatchObject(declined);
    expect(await tournament('visitor', 5, { ...add, type: 'register' })).toMatchObject(declined);
    const tablet = { kind: 'station', key: crypto.randomUUID() };
    const { code } = await station(tablet);
    const pair = { kind: 'pair', code, station: 1 };
    vi.stubEnv('TABLE_PAIRING', 'false');
    expect(await station(pair, host)).toEqual({ ok: false });
    expect(await display({ kind: 'display', key: crypto.randomUUID() })).toEqual({ status: 'revoked' });
    vi.stubEnv('TABLE_PAIRING', 'true');
    expect(await station(pair, host)).toEqual({ ok: true });
    vi.stubEnv('TABLE_PAIRING', 'false');
    expect(await tournament(host, 5, { type: 'lock' })).toMatchObject({ error: null });
    const call = { type: 'call', slot: 1, attempt: 1, station: 1 };
    vi.stubEnv('TABLE_ASSIGNMENTS', 'false');
    expect(await tournament(host, 6, call)).toMatchObject(declined);
    vi.stubEnv('TABLE_ASSIGNMENTS', 'true');
    expect(await tournament(host, 6, call)).toMatchObject({ error: null });
    vi.stubEnv('TABLE_ASSIGNMENTS', 'false');
    expect(await station({ ...tablet, command: { type: 'ready', seat: 0, slot: 1, attempt: 1 } })).toMatchObject({ assignment: { ready: [0] } });
    expect(await station({ kind: 'revoke', station: 1 }, host)).toEqual({ ok: true });
    expect(await station(tablet)).toEqual({ status: 'revoked' });
    expect(await tournament(host, 0, { type: 'read' })).toMatchObject({ view: { title: 'Pilot' } });
});
