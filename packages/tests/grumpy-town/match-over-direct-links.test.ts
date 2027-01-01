// @vitest-environment happy-dom
import { expect, it, onTestFinished } from 'vitest';

import { SimulatedTown } from './simulated-town.ts';

async function playRound(town: SimulatedTown, players: readonly string[]): Promise<void> {
    await town.host(players[0]);
    await town.until('one lobby', () => players.every((player) => town.view(player).match?.members.length === players.length), 10_000);
    for (const player of players) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    await town.until('all are ready', () => town.view(players[0]).match?.members.every((member) => member.ready) === true, 10_000);
    await town.act(players[0], { kind: 'start' });
    await town.until('all play', () => players.every((player) => town.view(player).match?.phase === 'playing'), 10_000);
}

function openTown(players: readonly string[]): SimulatedTown {
    const town = new SimulatedTown(players[0]);
    onTestFinished(() => town.stop());
    for (const player of players) {
        town.open(player);
    }
    town.setLinks('open');
    return town;
}

/** How many states the player confirms in ten seconds; the round may not pause meanwhile. */
async function countConfirmedStates(town: SimulatedTown, player: string): Promise<number> {
    const ticks = new Set<number | undefined>();
    for (let passedMs = 0; passedMs < 10_000; passedMs += 50) {
        await town.pass(50);
        const { match, recovering } = town.view(player);
        expect(recovering).toBe(false);
        ticks.add(match?.tick);
    }
    return ticks.size;
}

it('joins, readies and plays over the direct links when the server delivers too late', async () => {
    const players = ['zoe', 'bob', 'carol'];
    const town = openTown(players);
    // A match message that is older than its lifetime when the server delivers it is never handed on.
    town.loseDeliveries(1, 1);
    await playRound(town, players);
    expect(await countConfirmedStates(town, 'bob')).toBeGreaterThan(20);
});

it('keeps a round going through the server when the direct links silently die', async () => {
    const players = ['zoe', 'bob'];
    const town = openTown(players);
    await playRound(town, players);
    town.setLinks('dead');
    expect(await countConfirmedStates(town, 'bob')).toBeGreaterThan(20);
});

it('waits for no repeat when a player hears another one before it hears the host', async () => {
    const players = ['zoe', 'bob', 'carol'];
    const town = openTown(players);
    town.delayLink('zoe', 'bob', 200);
    await playRound(town, players);
    expect(await countConfirmedStates(town, 'bob')).toBeGreaterThan(15);
});
