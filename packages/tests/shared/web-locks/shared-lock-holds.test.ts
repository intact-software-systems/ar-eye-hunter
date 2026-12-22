import { readSharedLockHolds } from '@shared/web-locks/shared-lock-holds.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('shared Web Lock holds', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('reads a held name as held until its last holder has released it', async () => {
        const holds = readSharedLockHolds()!;
        const name = `test:shared-lock-holds:${crypto.randomUUID()}`;
        const releaseFirst = holds.startSharedHold(name);
        const releaseSecond = holds.startSharedHold(name);
        await vi.waitFor(async () => expect(await holds.readHeld(name)).toBe(true));

        await releaseFirst();
        const heldByOne = await holds.readHeld(name);
        await releaseSecond();

        expect([heldByOne, await holds.readHeld(name)]).toEqual([true, false]);
    });

    it('answers a release once the name is free of the hold', async () => {
        const holds = readSharedLockHolds()!;
        const name = `test:shared-lock-holds:${crypto.randomUUID()}`;
        const release = holds.startSharedHold(name);
        await vi.waitFor(async () => expect(await holds.readHeld(name)).toBe(true));

        await release();

        expect(await holds.readHeld(name)).toBe(false);
    });

    it('is absent in a runtime without Web Locks', () => {
        vi.stubGlobal('navigator', {});

        expect(readSharedLockHolds()).toBeUndefined();
    });
});
