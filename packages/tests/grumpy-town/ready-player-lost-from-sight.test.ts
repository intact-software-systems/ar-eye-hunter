// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from 'vitest';

import { LostStart } from '../../../apps/grumpy-town/src/match/lost-start.ts';
import { SimulatedTown } from './simulated-town.ts';

/** Zoe hosts a lobby with these players in it. */
async function openLobby(guests: readonly string[] = ['alice']): Promise<SimulatedTown> {
    const town = new SimulatedTown('zoe');
    onTestFinished(() => town.stop());
    town.open('zoe');
    guests.forEach((guest) => town.open(guest));
    await town.host('zoe');
    await town.until('one lobby', () => ['zoe', ...guests].every((player) => town.view(player).match?.members.length === guests.length + 1), 10_000);
    return town;
}

function readReady(town: SimulatedTown): readonly string[] {
    return town.view('zoe').match?.members.filter((member) => member.ready).map((member) => member.id) ?? [];
}

/** The room counts Alice as gone although her page goes on, as when the server stalls, and hears of her again. */
async function loseSightOfAlice(town: SimulatedTown): Promise<void> {
    // Her page has seen its last choice confirmed and sends it no more.
    await town.pass(1_000);
    town.hearLeave('alice');
    await town.until('the host is alone', () => town.view('zoe').match?.members.length === 1, 10_000);
    await town.until('alice is back', () => town.view('zoe').match?.members.length === 2, 20_000);
}

it('a player who was ready is ready again once the host sees them again, and the round can start', async () => {
    const town = await openLobby();
    await town.act('alice', { kind: 'ready', ready: true });
    await town.act('zoe', { kind: 'ready', ready: true });
    await town.until('both are ready', () => readReady(town).length === 2, 5_000);

    await loseSightOfAlice(town);
    expect(await town.until('both are ready without a press', () => readReady(town).length === 2, 5_000)).toBeLessThanOrEqual(500);
    await town.act('zoe', { kind: 'start' });
    await town.until('both play', () => ['zoe', 'alice'].every((player) => town.view(player).match?.phase === 'playing'), 10_000);
});

it('a player who took the choice back is not ready again', async () => {
    const town = await openLobby();
    await town.act('alice', { kind: 'ready', ready: true });
    await town.until('alice is ready', () => readReady(town).includes('alice'), 5_000);
    await town.act('alice', { kind: 'ready', ready: false });
    await town.until('alice is not ready', () => !readReady(town).includes('alice'), 5_000);

    await town.pass(1_000);
    const sent = town.countSent('ready');
    await loseSightOfAlice(town);
    await town.pass(5_000);
    expect(readReady(town)).toEqual([]);
    expect(town.countSent('ready')).toBe(sent);
});

it.each([true, false])('a player who takes the choice back without a connection is not ready, noticed by the host %s', async (isNoticed) => {
    const town = await openLobby();
    await town.act('alice', { kind: 'ready', ready: true });
    await town.until('alice is ready', () => readReady(town).includes('alice'), 5_000);
    await town.pass(1_000);
    town.cutOff('alice', 'closed');
    if (isNoticed) {
        town.hearLeave('alice');
        await town.until('the host is alone', () => town.view('zoe').match?.members.length === 1, 10_000);
    }
    // As a page does that has lost its graphics.
    await town.act('alice', { kind: 'ready', ready: false });
    town.bringBack('alice');
    await town.until('alice is back', () => town.view('zoe').match?.members.length === 2, 20_000);
    await town.pass(5_000);
    expect(readReady(town)).toEqual([]);
});

it('a ready choice counts for its own round only', async () => {
    const town = await openLobby();
    await town.act('alice', { kind: 'ready', ready: true });
    await town.act('zoe', { kind: 'ready', ready: true });
    await town.until('both are ready', () => readReady(town).length === 2, 5_000);
    await town.act('zoe', { kind: 'start' });
    await town.until('both play', () => ['zoe', 'alice'].every((player) => town.view(player).match?.phase === 'playing'), 10_000);
    await town.pass(1_000);
    const sent = town.countSent('ready');

    town.cutOff('alice', 'closed');
    await town.until('the round ends', () => town.view('zoe').match?.phase === 'interrupted', 60_000);
    town.bringBack('alice');
    await town.until('alice sees its end', () => town.view('alice').match?.phase === 'interrupted', 20_000);
    await town.pass(5_000);
    expect(town.countSent('ready')).toBe(sent);

    await town.act('zoe', { kind: 'rematch', nextMatchId: 'next' });
    await town.until('a new lobby', () => town.view('alice').match?.matchId === 'next', 10_000);
    await town.pass(5_000);
    expect(readReady(town)).toEqual([]);
    expect(town.countSent('ready')).toBe(sent);
    expect(town.isAtReloadSafePoint('alice')).toBe(true);
});

it('a player who loaded the page again chooses again, and one who left is gone', async () => {
    const town = await openLobby();
    await town.act('alice', { kind: 'ready', ready: true });
    await town.until('alice is ready', () => readReady(town).includes('alice'), 5_000);

    await town.reload('alice', 6_000);
    await town.until('alice is back', () => town.view('alice').match?.members.length === 2, 20_000);
    await town.pass(5_000);
    expect(readReady(town)).toEqual([]);

    town.cutOff('alice', 'closed');
    town.hearLeave('alice');
    await town.until('the host is alone', () => town.view('zoe').match?.members.length === 1, 10_000);
    await town.pass(10_000);
    expect(town.view('zoe').match?.members.map((member) => member.id)).toEqual(['zoe']);
});

it('a player is still ready after a change of host, and another one is not made ready', async () => {
    const town = await openLobby(['alice', 'bob', 'carol']);
    await town.act('bob', { kind: 'ready', ready: true });
    await town.until('bob is ready', () => readReady(town).includes('bob'), 5_000);
    await town.pass(1_000);
    town.cutOff('zoe', 'closed');
    town.hearLeave('zoe');
    await town.until('alice hosts', () => town.view('alice').isDirector && town.view('alice').match?.members.length === 3, 30_000);
    await town.pass(2_000);

    town.cutOff('bob', 'silent');
    town.hearLeave('bob');
    await town.until('bob is out', () => town.view('alice').match?.members.length === 2, 20_000);
    town.bringBack('bob');
    await town.until('bob is back', () => town.view('alice').match?.members.length === 3, 20_000);
    const readyNow = () => town.view('alice').match?.members.filter((member) => member.ready).map((member) => member.id);
    await town.until('bob is ready again', () => readyNow()?.includes('bob') === true, 5_000);
    await town.pass(2_000);
    expect(readyNow()).toEqual(['bob']);
    const sent = town.countSent('ready');
    await town.pass(3_000);
    expect(town.countSent('ready')).toBe(sent);
});

it('a player who watched a round and chose the next one is still ready in its lobby', async () => {
    const town = await openLobby(['bob']);
    for (const player of ['zoe', 'bob']) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    await town.until('both are ready', () => readReady(town).length === 2, 5_000);
    await town.act('zoe', { kind: 'start' });
    await town.until('both play', () => ['zoe', 'bob'].every((player) => town.view(player).match?.phase === 'playing'), 10_000);
    town.open('alice');
    await town.until('alice watches', () => town.view('alice').match?.phase === 'playing', 10_000);
    await town.act('alice', { kind: 'ready', ready: true });
    await town.pass(2_000);
    town.cutOff('bob', 'closed');
    await town.until('the round ends', () => town.view('zoe').match?.phase === 'interrupted', 60_000);

    await town.act('zoe', { kind: 'rematch', nextMatchId: 'next' });
    await town.until('alice is ready', () => town.view('zoe').match?.matchId === 'next' && readReady(town).includes('alice'), 10_000);
    await loseSightOfAlice(town);
    await town.until('alice is ready without a press', () => readReady(town).includes('alice'), 5_000);
    expect(readReady(town)).toEqual(['alice']);
});

it('a choice that a started round has no room for any more is not sent on', async () => {
    const town = await openLobby();
    for (const player of ['zoe', 'alice']) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    await town.until('both are ready', () => readReady(town).length === 2, 5_000);
    await town.pass(1_000);
    town.slowDown('alice', 300);
    await town.act('alice', { kind: 'ready', ready: false });
    await town.act('zoe', { kind: 'start' });
    await town.until('both play', () => ['zoe', 'alice'].every((player) => town.view(player).match?.phase === 'playing'), 10_000);
    await town.pass(1_000);
    const sent = town.countSent('ready');
    await town.pass(5_000);
    expect(town.countSent('ready')).toBe(sent);
});

describe('a host whose start was lost', () => {
    async function openReadyLobby(guests: readonly string[] = ['alice']) {
        const town = await openLobby(guests);
        for (const player of ['zoe', ...guests]) {
            await town.act(player, { kind: 'ready', ready: true });
        }
        await town.until('all are ready', () => readReady(town).length === guests.length + 1, 5_000);
        await town.pass(1_000);
        const lostStart = new LostStart();
        const seen = new Set<string>();
        const read = () => {
            lostStart.observe(town.view('zoe'));
            seen.add(lostStart.toText());
            return lostStart.toText();
        };
        return {
            town,
            read,
            seen,
            /** The host's page looks at each change; `request` runs before the start, as the round clock of guests does. */
            press: (request: () => Promise<void> = async () => {}) =>
                lostStart.press(town.view('zoe').match!, async () => {
                    await request();
                    await town.act('zoe', { kind: 'start' });
                }),
            watch: async (durationMs: number) => {
                for (let passed = 0; passed < durationMs; passed += 50) {
                    read();
                    await town.pass(50);
                }
                return read();
            },
            areAllPlaying: () => ['zoe', ...guests].every((player) => town.view(player).match?.phase === 'playing')
        };
    }
    const LOST = 'The round did not start. Press Start round again once everyone is ready.';
    const LOST_ALICE = 'The round did not start, because the town lost sight of alice. Press Start round again once everyone is ready.';

    it('reads whom the town lost sight of, until the round starts', async () => {
        const { town, read, press, watch, areAllPlaying } = await openReadyLobby();
        town.cutOff('alice', 'silent');
        await press();
        expect(await watch(500), 'while the start may still take effect').toBe('');

        town.hearLeave('alice');
        expect(await watch(2_000)).toBe(LOST_ALICE);
        town.bringBack('alice');
        await town.until('both are ready again', () => readReady(town).length === 2, 20_000);
        expect(read()).toBe(LOST_ALICE);

        await press();
        await town.until('both play', areAllPlaying, 10_000);
        expect(read()).toBe('');
    });

    it('reads it when the player was away and back while the start still waited for the server', async () => {
        const { town, press, watch } = await openReadyLobby();
        const answer = Promise.withResolvers<void>();
        const pressed = press(() => answer.promise);
        town.cutOff('alice', 'silent');
        town.hearLeave('alice');
        await watch(1_000);
        // Her page is back before her choice is.
        town.slowDown('alice', 500);
        town.bringBack('alice');
        await watch(40);
        answer.resolve();
        await pressed;
        expect(await watch(5_000)).toBe(LOST_ALICE);
        expect(town.isAtReloadSafePoint('zoe')).toBe(true);
    });

    it('reads it when a player took the choice back in the same moment', async () => {
        const { town, press, watch } = await openReadyLobby();
        await town.act('alice', { kind: 'ready', ready: false });
        await town.pass(35);
        await press();
        expect(await watch(2_000)).toBe(LOST);
        await town.act('alice', { kind: 'ready', ready: true });
        expect(await watch(3_000)).toBe(LOST);
        expect(town.isAtReloadSafePoint('zoe')).toBe(true);
    });

    it('names nobody whom only the page of the host lost sight of', async () => {
        const { town, press, watch } = await openReadyLobby();
        const answer = Promise.withResolvers<void>();
        const pressed = press(() => answer.promise);
        town.cutOff('zoe', 'silent');
        await watch(14_000);
        answer.reject(new Error('Command timed out'));
        await expect(pressed).rejects.toThrow('Command timed out');
        expect(await watch(1_000)).toBe(LOST);
    });

    it('names nobody who left after the start was lost', async () => {
        const { town, read, press, watch } = await openReadyLobby(['alice', 'bob']);
        await expect(press(async () => {
            throw new Error('Command timed out');
        })).rejects.toThrow('Command timed out');
        expect(read()).toBe(LOST);
        town.cutOff('bob', 'closed');
        town.hearLeave('bob');
        expect(await watch(5_000)).toBe(LOST);
    });

    it.each([0, 20, 40, 60, 90, 130])(
        'reads nothing when the own connection drops %d ms after the press and the round starts all the same',
        async (afterMs) => {
            const { town, press, watch, seen, areAllPlaying } = await openReadyLobby();
            await press();
            await town.pass(afterMs);
            town.cutOff('zoe', 'closed');
            await watch(1_000);
            town.bringBack('zoe');
            await watch(8_000);
            expect(areAllPlaying()).toBe(true);
            expect([...seen]).toEqual(['']);
        }
    );

    it('reads nothing when the round starts at the first press, however slowly, nor at a second press meanwhile', async () => {
        const { town, press, watch, seen, areAllPlaying } = await openReadyLobby();
        const answer = Promise.withResolvers<void>();
        const pressed = press(() => answer.promise);
        await press();
        await watch(3_000);
        answer.resolve();
        await pressed;
        await watch(8_000);
        expect(areAllPlaying()).toBe(true);
        expect([...seen]).toEqual(['']);
    });

    it('is forgotten in another lobby', async () => {
        const { town } = await openReadyLobby();
        const lostStart = new LostStart();
        const view = town.view('zoe');
        await lostStart.press(view.match!, async () => {});
        lostStart.observe(view);
        expect(lostStart.toText()).toBe(LOST);
        lostStart.observe({ ...view, match: { ...view.match!, matchId: 'next' } });
        expect(lostStart.toText()).toBe('');
    });

    it('is forgotten once another player hosts', async () => {
        const { town, read, press, watch } = await openReadyLobby();
        await expect(press(async () => {
            throw new Error('Command timed out');
        })).rejects.toThrow();
        expect(read()).toBe(LOST);
        town.cutOff('zoe', 'closed');
        town.hearLeave('zoe');
        await town.until('alice hosts', () => town.view('alice').isDirector, 30_000);
        town.bringBack('zoe');
        expect(await watch(5_000)).toBe('');
    });
});
