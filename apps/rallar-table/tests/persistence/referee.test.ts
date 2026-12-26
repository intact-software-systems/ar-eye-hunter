import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';
import { openTable, startTable } from '../game-night/round-table.ts';

test('a restarted referee keeps the accepted result but clears grants and recalls an unfinished shared game', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'table-recovery-'));
    const closesAt = Date.now() + 120000;
    let store = await openTableSnapshots(directory);
    const config = { closesAt, snapshots: async () => store };
    const host = 'organizer';
    try {
        const before = await startTable('four-in-a-row', config);
        const { tournament, station } = before;
        await tournament(host, 0, { type: 'create', title: 'Recovery' });
        for (const [index, name] of ['Ari', 'Bo', 'Cal', 'Dee'].entries()) {
            await tournament(host, index + 1, { type: 'add', name, publicName: false });
        }
        await tournament(host, 5, { type: 'lock' });
        const tablet = { kind: 'station', key: crypto.randomUUID() };
        const { code } = await station(tablet);
        await station({ kind: 'pair', code, station: 1 }, host);
        await tournament(host, 6, { type: 'call', slot: 1, attempt: 1, station: 1 });
        const attempt = { slot: 1, attempt: 1 };
        for (const seat of [0, 1]) {
            await station({ ...tablet, command: { type: 'ready', ...attempt, seat } });
        }
        for (const [revision, action] of [0, 4, 1, 4, 2, 4, 3].entries()) {
            const command = { ...attempt, type: 'turn', seat: revision % 2, id: '6/1/1', revision, action };
            expect(await station({ ...tablet, command })).toMatchObject({ error: null });
        }
        expect(await tournament(host, 16, { type: 'call', slot: 2, attempt: 1, station: 1 })).toMatchObject({ error: null });
        await store.close();
        store = await openTableSnapshots(directory);
        const after = await openTable('four-in-a-row', config);
        after.event.inactive = 'visitor';
        expect(await after.tournament('visitor', 0, { type: 'read' })).toMatchObject({ view: null });
        after.event.inactive = undefined;
        const [recovered, concurrent] = await Promise.all([
            after.tournament('visitor', 0, { type: 'read' }),
            after.tournament(host, 0, { type: 'read' })
        ]);
        expect(concurrent).toMatchObject({ error: null, view: { title: 'Recovery' } });
        expect(recovered).toMatchObject({
            view: {
                title: 'Recovery',
                stations: [],
                cup: {
                    assignments: [],
                    draw: {
                        matches: [
                            { winner: 1 },
                            { attempt: 2 },
                            { players: [1, null] }
                        ]
                    }
                }
            }
        });
        expect(JSON.stringify(recovered)).not.toContain('Ari');
        expect(await after.station(tablet)).toMatchObject({ status: 'pending' });
        const persisted = await store.read('night', closesAt);
        expect(persisted?.value).not.toContain(tablet.key);
        expect(persisted?.value).not.toContain('Bearer');
    }
    finally {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    }
}, 30000);
