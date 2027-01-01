import { afterEach, expect, it, vi } from 'vitest';
import { revisionDigest, splitTransfer } from '../../../../apps/fjordfall/src/multiplayer/publication/transfer.ts';

import { Either } from '@shared/resilience/Either.ts';

import { packWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import { RoomDocument, type Revision } from '../../../../apps/fjordfall/src/multiplayer/room-document.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const roomRef = { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' };
const world = createWorld('shared');
const crdt = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        crdt,
        ws: { status: () => ({ isOpen: true }) },
        director: { status: () => ({ isFresh: true }) },
        messages: { readUsage: () => ({ own: { bytes: 0 }, limits: { maxBytes: 4_194_304 } }) }
    }
}));

interface Snapshot {
    readonly value: { head: { revision: number; data: string; author: string; epoch: number; }; };
}

class Replica {
    status = 'synced';
    failures: { retryable: boolean; }[] = [];
    private latest: Snapshot | undefined;
    private listener: ((snapshot: Snapshot) => void) | undefined;
    publish(snapshot: Snapshot) {
        this.latest = snapshot;
        return this.listener?.(snapshot);
    }
    subscribe(listener: (snapshot: Snapshot) => void) {
        this.listener = listener;
        if (this.latest) {
            listener(this.latest);
        }
        return () => {
            this.listener = undefined;
        };
    }
    read() {
        return this.latest?.value ?? {};
    }
    async sync() {
        return { status: this.status };
    }
    async applyLocal() {
        return Either.ofRight({ updateId: 'one' });
    }
    health() {
        return { pendingUpdateCount: 0, seenUpdateCount: 0 };
    }
    pendingUpdates() {
        return [];
    }
    failedPendingUpdates() {
        return this.failures;
    }
    async close() {}
}

async function openDocument() {
    const replica = new Replica();
    crdt.open.mockResolvedValueOnce(replica);
    const received: Revision[] = [];
    const document = await RoomDocument.open(roomRef, 7, (entry) => received.push(entry));
    return { replica, document, received };
}

afterEach(() => {
    vi.useRealTimers();
});

it('keeps an admitted pending edit and reports a subsequent permanent refusal to the room', async () => {
    const { replica, document, received } = await openDocument();
    expect(await document.seed(world)).toBeUndefined();
    expect(received[0]?.world).toEqual(world);
    expect(document.failed).toBe(false);
    replica.failures = [{ retryable: false }];
    expect(document.failed).toBe(true);
    await document.close();
});

it('keeps the previous head when a right result lists a permanent refusal', async () => {
    const { replica, document } = await openDocument();
    await document.seed(world);
    const data = await packWorld({ ...world, name: 'Rejected' });
    replica.applyLocal = async () => {
        replica.failures = [{ retryable: false }];
        return Either.ofRight({ updateId: 'two' });
    };
    expect(await document.propose({ id: 'edit', base: 1, data }, () => true)).toBeTruthy();
    expect(document.head?.revision).toBe(1);
    await document.close();
});

it.each(['failed', 'deferred'])('rejects a %s catch-up request', async (status) => {
    const { replica, document } = await openDocument();
    replica.status = status;
    await expect(document.follow()).rejects.toThrow();
    await document.close();
});

it('waits for an advertised revision and fences late arrivals after expiry', async () => {
    const { replica, document, received } = await openDocument();
    const data = await packWorld(world);
    const head = { revision: 1, author: 'seed', epoch: 7, data };
    await document.confirm(1, await revisionDigest(head));
    const following = document.follow();
    await replica.publish({ value: { head } });
    await following;
    expect(document.head?.world).toEqual(world);
    vi.useFakeTimers();
    const result = expect(document.sync(3)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(10001);
    await result;
    await replica.publish({ value: { head: { ...head, revision: 3 } } });
    expect(received.map((entry) => entry.revision)).toEqual([1]);
    await document.close();
});

it('opens a version once however often the heartbeat names it meanwhile', async () => {
    const { replica, document, received } = await openDocument();
    const data = await packWorld(world);
    const { manifest, chunks: [part] } = await splitTransfer(data);
    const digest = await revisionDigest({ revision: 1, epoch: 7, author: 'seed', data });
    let openings = 0;
    const board = {
        head: { revision: 1, epoch: 7, author: 'seed', data: '', manifest },
        get chunk128() {
            openings++;
            return part;
        }
    };
    await document.confirm(1, digest);
    const following = document.follow();
    await Promise.resolve();
    const read = replica.publish({ value: board });
    await Promise.all([document.confirm(1, digest), replica.publish({ value: board }), document.confirm(1, digest), read]);
    await following;

    expect(openings).toBe(1);
    expect(received.map((entry) => entry.revision)).toEqual([1]);
    await document.close();
});

it('stops further publication if the platform throws after applying an edit', async () => {
    const { replica, document } = await openDocument();
    replica.applyLocal = async () => {
        replica.failures = [{ retryable: true }];
        throw new Error('Could not finish the local edit');
    };
    expect(await document.seed(world)).toBeTruthy();
    expect(document.failed).toBe(true);
    expect(document.head).toBeUndefined();
    await document.close();
});

it('queues the change of turn behind acceptance of an edit', async () => {
    const { document } = await openDocument();
    await document.seed(world);
    const data = await packWorld({ ...world, name: 'Revised' });
    const proposal = document.propose({ id: 'edit', base: 1, data }, () => true);
    let playWorld = '';
    await document.onTurn(() => {
        playWorld = document.head?.world.name ?? '';
    });
    expect(await proposal).toBeUndefined();
    expect(playWorld).toBe('Revised');
    await document.close();
});

it('accepts a newer snapshot during catch-up and cancels a missing revision on close', async () => {
    const { replica, document, received } = await openDocument();
    const data = await packWorld(world);
    const head = { revision: 1, author: 'seed', epoch: 7, data };
    await document.confirm(1, await revisionDigest(head));
    replica.publish({ value: { head } });
    await document.follow();

    const catchUp = document.sync(2);
    await document.confirm(3, await revisionDigest({ ...head, revision: 3 }));
    await replica.publish({ value: { head: { ...head, epoch: 6, revision: 9 } } });
    await replica.publish({ value: { head: { ...head, revision: 3 } } });
    await catchUp;
    expect(received.map((entry) => entry.revision)).toEqual([1, 3]);

    const missing = expect(document.sync(4)).rejects.toThrow();
    await document.close();
    await missing;
    await replica.publish({ value: { head: { ...head, revision: 4 } } });
    expect(document.head?.revision).toBe(3);
});

it('stages the next large revision separately so a partial publication cannot corrupt the previous one', async () => {
    const { replica, document } = await openDocument();
    const keys: string[] = [];
    replica.applyLocal = async (op?: { operations: { key: string; }[]; }) => {
        keys.push(op!.operations[0].key);
        return Either.ofRight({ updateId: 'one' });
    };
    const edits: Record<string, 'Grass'> = {};
    for (let i = 0; i < 7500; i++) {
        edits[(i % 100) + ',-1,' + (20 + Math.floor(i / 100))] = 'Grass';
    }
    const large = { ...world, terrain: { landscape: 'Grasslands', size: 256, seed: 1, night: false, weather: 'Clear', fog: 20, edits } } as const;
    await document.seed(large);
    const first = keys.splice(0).filter((key) => key !== 'head');
    expect(first.length).toBeGreaterThan(1);
    await document.seed({ ...large, name: 'Second' });
    expect(keys.filter((key) => first.includes(key))).toEqual([]);
    await document.close();
});

it('ignores a valid drawing published without the director confirming both content and author', async () => {
    const { replica, document, received } = await openDocument();
    const head = { revision: 1, epoch: 7, author: 'seed', data: await packWorld(world) };
    const joining = document.follow();
    await Promise.resolve();
    await replica.publish({ value: { head } });
    expect(received).toHaveLength(0);
    await document.confirm(1, await revisionDigest(head));
    await joining;
    const next = { ...head, revision: 2 };
    await document.confirm(2, await revisionDigest(next));
    await replica.publish({ value: { head: { ...next, author: 'fake' } } });
    await replica.publish({ value: { head: { ...next, data: await packWorld({ ...world, name: 'fake' }) } } });
    expect(received.map((entry) => entry.revision)).toEqual([1]);
    await replica.publish({ value: { head: next } });
    expect(received.map((entry) => entry.revision)).toEqual([1, 2]);
    await document.close();
});
