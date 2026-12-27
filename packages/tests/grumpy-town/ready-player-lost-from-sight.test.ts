// @vitest-environment happy-dom
import { expect, it, onTestFinished } from 'vitest';

import { SimulatedTown } from './simulated-town.ts';

/** Zoe hosts a lobby with Alice in it. */
async function openLobby(): Promise<SimulatedTown> {
    const town = new SimulatedTown('zoe');
    onTestFinished(() => town.stop());
    town.open('zoe');
    town.open('alice');
    await town.host('zoe');
    await town.until('one lobby', () => ['zoe', 'alice'].every((player) => town.view(player).match?.members.length === 2), 10_000);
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
    await town.until('both are ready without a press', () => readReady(town).length === 2, 5_000);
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
