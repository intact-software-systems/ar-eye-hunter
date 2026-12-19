import { expect, it } from 'vitest';

import { CloudLibrary, type CloudDocument, type CloudStorage } from '../../../../apps/fjordfall/src/library/cloud-library.ts';
import type { LibraryVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { compressFile } from '../../../../apps/fjordfall/src/world/storage/compressed-file.ts';

const version: LibraryVersion = { format: 1, id: 'river', parent: '', kind: 'World', folder: 'Maps', world: createWorld('delta') };

class Accounts implements CloudStorage {
    readonly entries = new Map<string, Record<string, string>>();
    offline = false;
    async read(document: CloudDocument) {
        if (this.offline) {
            throw new Error('lost connection');
        }
        return this.entries.get(JSON.stringify(document)) ?? {};
    }
    async append(document: CloudDocument, id: string, value: string) {
        if (this.offline) {
            throw new Error('lost connection');
        }
        this.entries.set(JSON.stringify(document), { ...this.entries.get(JSON.stringify(document)), [id]: value });
        return true;
    }
}
it('only uploads with opt-in, retries failures, merges independent versions and isolates accounts', async () => {
    const accounts = new Accounts();
    const cloud = new CloudLibrary(accounts, 'alice');
    const other = new CloudLibrary(accounts, 'bob');
    expect((await cloud.sync([version])).left).toBeTruthy();
    expect(accounts.entries.size).toBe(0);
    cloud.enable();
    accounts.offline = true;
    expect((await cloud.sync([version])).left).toBeTruthy();
    accounts.offline = false;
    expect((await cloud.sync([version])).right).toEqual([version]);
    other.enable();
    expect((await other.sync([])).right).toEqual([]);
    const second = new CloudLibrary(accounts, 'alice');
    second.enable();
    const copy = { ...version, id: 'more', parent: 'river' };
    expect((await second.sync([copy])).right).toEqual([version, copy]);
    expect((await cloud.sync([])).right).toEqual([version, copy]);
    expect((await cloud.sync([{ ...version, folder: 'Clash' }])).left).toBeTruthy();
    expect((await cloud.sync([])).right).toEqual([version, copy]);
});
it('discards a read that completes after logout', async () => {
    const accounts = new Accounts();
    const cloud = new CloudLibrary(accounts, 'alice');
    cloud.enable();
    const result = cloud.sync([version]);
    cloud.close();
    expect((await result).left).toBeTruthy();
    expect(accounts.entries.size).toBe(0);
});
it('shares one authenticated encrypted copy without its key and rejects malformed or tampered copies', async () => {
    const accounts = new Accounts();
    const sender = new CloudLibrary(accounts, 'alice');
    const receiver = new CloudLibrary(accounts, 'bob');
    const code = (await sender.share(version)).right!;
    const stored = JSON.stringify([...accounts.entries]);
    expect(stored).not.toContain(code.split('.')[1]);
    expect(stored).not.toContain('Maps');
    expect((await receiver.preview(code)).right?.world).toEqual(version.world);
    expect((await receiver.preview('abc')).left).toBeTruthy();
    expect((await receiver.preview(code.split('.')[0] + '.' + 'A'.repeat(43))).left).toBeTruthy();
    const packet = [...accounts.entries.values()][0];
    packet.copy = 'A' + packet.copy.slice(2);
    expect((await receiver.preview(code)).left).toBeTruthy();
});
it('keeps both device branches, rejects cyclic ancestry and never appends a partial malformed batch', async () => {
    const accounts = new Accounts();
    const first = new CloudLibrary(accounts, 'alice');
    const second = new CloudLibrary(accounts, 'alice');
    first.enable();
    second.enable();
    await first.sync([version]);
    const north = { ...version, id: 'north', parent: version.id };
    const south = { ...version, id: 'south', parent: version.id };
    await Promise.all([first.sync([north]), second.sync([south])]);
    expect((await first.sync([])).right?.map((entry) => entry.id).sort()).toEqual(['north', 'river', 'south']);
    const a = { ...version, id: 'a', parent: 'b' };
    const b = { ...version, id: 'b', parent: 'a' };
    expect((await first.sync([a, b])).left).toBeTruthy();
    expect((await second.sync([])).right).toHaveLength(3);
});
it('does not report a read or refused write as an uploaded revision', async () => {
    const cloud = new CloudLibrary({ read: async () => ({}), append: async () => false }, 'alice');
    cloud.enable();
    expect((await cloud.sync([version])).left).toMatch(/retry/i);
});

it('returns the merged account after concurrent uploads cross the write cap and permits read-only recovery', async () => {
    const accounts = new Accounts();
    const east = new CloudLibrary(accounts, 'alice');
    const west = new CloudLibrary(accounts, 'alice');
    east.enable();
    west.enable();
    const initial = Array.from({ length: 127 }, (_, index) => ({ ...version, id: 'map' + index }));
    expect((await east.sync(initial)).right).toHaveLength(127);
    const first = { ...version, id: 'east' };
    const second = { ...version, id: 'west' };
    const receipts = await Promise.all([east.sync([first]), west.sync([second])]);
    expect(receipts.every((receipt) => receipt.right)).toBe(true);
    expect(receipts.some((receipt) => receipt.right?.length === 129)).toBe(true);
    const refreshed = await west.sync([]);
    expect(refreshed.right).toHaveLength(129);
    expect(refreshed.right?.map((entry) => entry.id)).toEqual(expect.arrayContaining(['east', 'west']));
    expect((await east.sync([first])).right).toHaveLength(129);
    expect((await west.sync([version])).left).toMatch(/full/i);
    expect((await east.sync([])).right).toHaveLength(129);
}, 20000);

it('keeps bounded expanded-byte overflow readable without admitting additional versions', async () => {
    const accounts = new Accounts();
    const cloud = new CloudLibrary(accounts, 'alice');
    cloud.enable();
    const remote: Record<string, string> = {};
    const document = { kind: 'principal', principalId: 'alice' } as const;
    const peer = new CloudLibrary(accounts, 'alice');
    peer.enable();
    const east = { ...version, id: 'east' };
    const west = { ...version, id: 'west' };
    const spare = new TextEncoder().encode(JSON.stringify(east)).length;
    for (let index = 0; index < 8; index++) {
        const id = 'overshoot' + index;
        remote[id] = await compressFile(JSON.stringify({ ...version, id }).padEnd(4 * 1024 * 1024 - (index === 0 ? spare : 0)));
    }
    accounts.entries.set(JSON.stringify(document), remote);
    const receipts = await Promise.all([cloud.sync([east]), peer.sync([west])]);
    expect(receipts.some((receipt) => receipt.right?.length === 10)).toBe(true);
    expect((await cloud.sync([])).right).toHaveLength(10);
    expect((await cloud.sync([version])).left).toMatch(/full/i);
    expect(Object.keys(await accounts.read(document))).toHaveLength(10);
}, 20000);

it('does not report success when an admitted update disappears before readback', async () => {
    const cloud = new CloudLibrary({ read: async () => ({}), append: async () => true }, 'alice');
    cloud.enable();
    expect((await cloud.sync([version])).left).toMatch(/retry/i);
});
