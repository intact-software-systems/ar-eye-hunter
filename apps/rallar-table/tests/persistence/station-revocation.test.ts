import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi, type Mock } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';
import type { TableSnapshotStore } from '../../server/persistence/table-snapshot-store.ts';
import { startTable, type RoundTable } from '../game-night/round-table.ts';

const host = 'organizer';
const revoke = { kind: 'revoke', station: 1 };

interface ReadyStation {
    readonly snapshots: Mock<() => Promise<TableSnapshotStore>>;
    readonly store: TableSnapshotStore;
    readonly station: RoundTable['station'];
    readonly screen: ApiJsonObject;
    pair(): Promise<ApiJsonObject>;
    readTV(): Promise<ApiJsonObject>;
}

async function readyStation(): Promise<ReadyStation> {
    const directory = await mkdtemp(join(tmpdir(), 'table-revoke-'));
    const store = await openTableSnapshots(directory);
    onTestFinished(async () => {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    });
    const snapshots = vi.fn(async () => store);
    const { station, tournament, display } = await startTable('four-in-a-row', { closesAt: Date.now() + 60000, snapshots });
    await tournament(host, 0, { type: 'create', title: 'Cup' });
    for (const [i, name] of ['One', 'Two', 'Three', 'Four'].entries()) {
        await tournament(host, i + 1, { type: 'add', name, publicName: true });
    }
    await tournament(host, 5, { type: 'lock' });
    const tv = { kind: 'display', key: crypto.randomUUID() };
    await display({ kind: 'pair', code: (await display(tv)).code }, host);
    async function pair() {
        const screen = { kind: 'station', key: crypto.randomUUID() };
        const { code } = await station(screen);
        expect(await station({ kind: 'pair', station: 1, code }, host)).toEqual({ ok: true });
        return screen;
    }
    const screen = await pair();
    await tournament(host, 6, { type: 'call', slot: 1, attempt: 1, station: 1 });
    for (const seat of [0, 1]) {
        await station({ ...screen, command: { type: 'ready', seat, slot: 1, attempt: 1 } });
    }
    expect(await station(screen)).toMatchObject({ assignment: { ready: [0, 1] } });
    return { snapshots, store, station, screen, pair, readTV: () => display(tv) };
}

test('a replacement cannot inherit ready seats when saving the recall failed', async () => {
    const { store, station, screen, pair, readTV } = await readyStation();
    vi.spyOn(store, 'save').mockRejectedValueOnce(new Error('Storage offline'));
    const reply = await station(revoke, host);
    expect(await station(screen)).toEqual({ status: 'revoked' });
    const replacement = await pair();
    const initial = await station(replacement);
    expect(await station(replacement)).toMatchObject({ status: 'live', assignment: null });
    expect(initial).toMatchObject({ status: 'live', assignment: null });
    expect(reply).toEqual({ closed: 4002 });
    expect(await readTV()).toMatchObject({
        tournament: { view: { cup: { assignments: [], draw: { matches: [{ attempt: 2 }, { attempt: 1 }, { attempt: 1 }] } } } }
    });
}, 20000);

test('revoking during a turn denies access immediately and commits the recall before acknowledging it', async () => {
    const { store, station, screen, readTV } = await readyStation();
    const saving = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const save = store.save.bind(store);
    vi.spyOn(store, 'save').mockImplementationOnce(async (command) => {
        saving.resolve();
        await resume.promise;
        return save(command);
    });
    const turn = station({ ...screen, command: { type: 'turn', id: '6/1/1', slot: 1, attempt: 1, seat: 0, revision: 0, action: 2 } });
    await saving.promise;
    const revoked = station(revoke, host);
    await expect.poll(readTV).toMatchObject({ tournament: { view: { stations: [] } } });
    const denied = await station(screen);
    resume.resolve();
    expect(denied).toEqual({ status: 'revoked' });
    expect(await turn).toEqual({ status: 'revoked' });
    expect(await revoked).toEqual({ ok: true });
    expect(await readTV()).toMatchObject({
        tournament: { view: { cup: { assignments: [], draw: { matches: [{ attempt: 2 }, { attempt: 1 }, { attempt: 1 }] } } } }
    });
}, 20000);

test('a replacement cannot inherit seats when the store could not even open for recall', async () => {
    const { snapshots, station, pair } = await readyStation();
    snapshots.mockRejectedValueOnce(new Error('Unavailable'));
    expect(await station(revoke, host)).toEqual({ closed: 4002 });
    expect(await station(await pair())).toMatchObject({ status: 'live', assignment: null });
}, 20000);
