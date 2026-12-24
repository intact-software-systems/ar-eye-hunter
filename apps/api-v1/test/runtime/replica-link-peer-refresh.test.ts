import { describe, expect, test } from 'bun:test';

import { createReplicaLinkPeerRefresh } from '../../src/runtime/replica-link/create-replica-link-peer-refresh.ts';

interface PendingRead {
    resolve(peers: readonly string[]): void;
    reject(error: Error): void;
}

function createHarness() {
    const reads: PendingRead[] = [];
    const applied: (readonly string[])[] = [];
    const refresh = createReplicaLinkPeerRefresh(
        () => new Promise<readonly string[]>((resolve, reject) => reads.push({ resolve, reject })),
        (peers) => applied.push(peers)
    );
    return { reads, applied, refresh };
}

const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('the peer refresh of the replica links', () => {
    test('applies what one read answers', async () => {
        const { reads, applied, refresh } = createHarness();
        const done = refresh();
        reads[0]!.resolve(['b']);
        await done;

        expect(applied).toEqual([['b']]);
    });

    test('answers every request made during a read with one read that starts after it', async () => {
        const { reads, applied, refresh } = createHarness();
        const first = refresh();
        const during = [refresh(), refresh(), refresh()];
        await settle();
        expect(reads.length).toBe(1);

        reads[0]!.resolve(['b']);
        await first;
        await settle();
        expect(reads.length).toBe(2);

        reads[1]!.resolve(['b', 'c']);
        await Promise.all(during);
        await settle();
        expect(applied).toEqual([['b'], ['b', 'c']]);
        expect(reads.length).toBe(2);
    });

    test('starts a read at once when none is in flight, also after an earlier one ended', async () => {
        const { reads, refresh } = createHarness();
        const first = refresh();
        expect(reads.length).toBe(1);
        reads[0]!.resolve(['b']);
        await first;

        void refresh();
        expect(reads.length).toBe(2);
    });

    test('still makes the read asked for during a read that then fails', async () => {
        const { reads, applied, refresh } = createHarness();
        const failed = refresh();
        const during = refresh();
        reads[0]!.reject(new Error('database gone'));
        await expect(failed).rejects.toThrow('database gone');
        await settle();

        reads[1]!.resolve(['b']);
        await during;
        expect(applied).toEqual([['b']]);
    });

    test('reports a failed read to those who asked for it, applies nothing, and reads again when asked', async () => {
        const { reads, applied, refresh } = createHarness();
        const failed = refresh();
        reads[0]!.reject(new Error('database gone'));
        await expect(failed).rejects.toThrow('database gone');
        expect(applied).toEqual([]);

        const next = refresh();
        await settle();
        reads[1]!.resolve(['b']);
        await next;
        expect(applied).toEqual([['b']]);
    });
});
