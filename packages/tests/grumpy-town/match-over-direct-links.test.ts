// @vitest-environment happy-dom
import { expect, it, onTestFinished } from 'vitest';

import { TOWN_MATCH_RATE } from '../../../apps/grumpy-town/src/match/town-match.ts';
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

function openTown(players: readonly string[], links: 'none' | 'open' | 'dead' = 'open'): SimulatedTown {
    const town = new SimulatedTown(players[0]);
    onTestFinished(() => town.stop());
    for (const player of players) {
        town.open(player);
    }
    town.setLinks(links);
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

it.each(
    [
        ['take everything and deliver nothing', 'dead', 0],
        ['lose one message in a hundred', 'open', 0.01],
        ['lose one message in ten', 'open', 0.1]
    ] as const
)('plays as fast as through the server alone when the direct links %s', async (_case, links, lostShare) => {
    const players = ['zoe', 'bob', 'carol'];
    const counts: number[] = [];
    for (const way of ['none', links] as const) {
        const town = openTown(players, way);
        town.loseOnLinks(lostShare, 7);
        await playRound(town, players);
        counts.push(await countConfirmedStates(town, 'bob'));
    }
    const [throughServer, withLinks] = counts;
    expect(withLinks).toBeGreaterThanOrEqual(throughServer * 0.95);
});

// The server neither repeats nor removes a copy of what the match sends, so the match has to (D1531).
it('plays through the server alone when it loses one message in ten and delivers each again after newer ones', async () => {
    const players = ['zoe', 'bob', 'carol'];
    const town = openTown(players, 'none');
    town.loseDeliveries(0.1, 7);
    town.repeatDeliveries(400);
    await playRound(town, players);
    const before = town.view('bob').match!.tick;
    await countConfirmedStates(town, 'bob');
    expect(town.view('bob').match!.tick - before).toBeGreaterThan(TOWN_MATCH_RATE * 9);
});

it('waits for no repeat when, beside a slow server, a player hears another one before it hears the host', async () => {
    const players = ['zoe', 'bob', 'carol'];
    const town = openTown(players);
    town.loseDeliveries(1, 1);
    town.delayLink('zoe', 'bob', 200);
    await playRound(town, players);
    expect(await countConfirmedStates(town, 'bob')).toBeGreaterThan(15);
});

it.each(['zoe', 'bob'])('plays on over the direct links without a warning while the socket of %s is away', async (player) => {
    const players = ['zoe', 'bob', 'carol'];
    const town = openTown(players);
    await playRound(town, players);
    await countConfirmedStates(town, 'bob');
    const proposalsBefore = town.countLinkSent('proposal');
    await countConfirmedStates(town, 'bob');
    const proposals = town.countLinkSent('proposal') - proposalsBefore;

    town.loseSocket(player);
    const warnings = new Set<string>();
    const proposalsAtLoss = town.countLinkSent('proposal');
    for (let passedMs = 0; passedMs < 10_000; passedMs += 50) {
        await town.pass(50);
        warnings.add(town.view(player).error);
        expect(town.view('bob').recovering).toBe(false);
    }

    expect([...warnings]).toEqual(['']);
    expect(town.countLinkSent('proposal') - proposalsAtLoss).toBeLessThanOrEqual(proposals * 1.1);
});

it('shows no warning in a lobby whose player lost the socket for a moment', async () => {
    const players = ['zoe', 'bob', 'carol'];
    const town = openTown(players);
    await town.host('zoe');
    await town.until('one lobby', () => players.every((player) => town.view(player).match?.members.length === 3), 10_000);

    town.loseSocket('zoe');
    await town.pass(1_500);
    town.restoreSocket('zoe');
    await town.pass(5_000);

    expect(town.view('zoe').error).toBe('');
});
