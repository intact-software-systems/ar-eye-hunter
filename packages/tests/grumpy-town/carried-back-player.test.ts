// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from 'vitest';

import { TownMatchPresentation } from '../../../apps/grumpy-town/src/match/presentation/town-match-presentation.ts';
import { SimulatedTown } from './simulated-town.ts';

const FRAME_MS = 100;

const PLAYERS = ['zoe', 'alice', 'bob', 'carol'];

/** Carol, who dashed once, comes back to a round that the others play on from a moment before that dash. */
async function openTownAheadOfItsHost(): Promise<{ town: SimulatedTown; ahead: number; }> {
    const town = new SimulatedTown('zoe');
    onTestFinished(() => town.stop());
    for (const player of PLAYERS) {
        town.open(player);
    }
    await town.host('zoe');
    await town.until('one lobby', () => PLAYERS.every((player) => town.view(player).match?.members.length === PLAYERS.length), 10_000);
    for (const player of PLAYERS) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    await town.until('all are ready', () => town.view('zoe').match?.members.every((member) => member.ready) === true, 10_000);
    await town.act('zoe', { kind: 'start' });
    await town.until('all play', () => PLAYERS.every((player) => town.view(player).match?.phase === 'playing'), 10_000);
    await town.pass(5_000);

    town.cutOff('alice', 'silent');
    town.cutOff('bob', 'silent');
    await town.until('the round goes on without them', () => town.view('carol').match?.members.length === 2, 25_000);
    town.setControls('carol', { x: 0, z: 0, dash: 1 });
    await town.until('carol dashed', () => readDashes(town) === 1, 5_000);
    town.cutOff('zoe', 'silent');
    town.cutOff('carol', 'silent');
    town.bringBack('alice');
    town.bringBack('bob');
    await town.until('alice hosts', () => town.view('alice').isDirector, 20_000);
    await town.until('alice and bob play on', () => ['alice', 'bob'].every((player) => !town.view(player).recovering), 20_000);
    const ahead = town.view('carol').match?.tick ?? 0;
    expect(ahead).toBeGreaterThan(town.view('alice').match?.tick ?? 0);
    town.bringBack('carol');
    return { town, ahead };
}

function readDashes(town: SimulatedTown): number | undefined {
    return town.view('carol').match?.players.find((player) => player.id === 'carol')?.consumedDash;
}

describe('a player that follows the host back to an earlier moment of the running round', () => {
    it('sees its figure move from there', async () => {
        const { town, ahead } = await openTownAheadOfItsHost();
        const presentation = new TownMatchPresentation();
        const showCarol = () => {
            const { match, inputGeneration, recovering, livePoses } = town.view('carol');
            const player = match!.players.find((candidate) => candidate.id === 'carol')!;
            const shown = presentation.advance({
                player,
                livePose: livePoses?.players.find((pose) => pose.id === 'carol'),
                town: match!.town,
                matchId: match!.matchId,
                inputGeneration,
                enabled: !recovering,
                controls: { x: 1, z: 0, dash: 0 },
                seconds: FRAME_MS / 1_000
            });
            return { confirmed: player.elapsed, shown: shown.elapsed };
        };
        for (let waited = 0; (town.view('carol').match?.tick ?? 0) >= ahead; waited += FRAME_MS) {
            expect(waited).toBeLessThan(12_000);
            showCarol();
            await town.pass(FRAME_MS);
        }
        expect(town.view('carol').match?.phase).toBe('playing');
        for (let frame = 0; frame < 10; frame += 1) {
            const { confirmed, shown } = showCarol();
            expect(shown - confirmed).toBeLessThan(1);
            await town.pass(FRAME_MS);
        }
    });

    it('does not dash again for a dash the round has lost', async () => {
        const { town, ahead } = await openTownAheadOfItsHost();
        await town.until('carol follows the host', () => (town.view('carol').match?.tick ?? 0) < ahead, 12_000);
        expect(readDashes(town)).toBe(0);
        await town.pass(3_000);
        expect(town.view('carol')).toMatchObject({ recovering: false, match: { phase: 'playing' } });
        expect(readDashes(town)).toBe(0);
    });

    it('waits anew for the others after an interruption of its own', async () => {
        const { town, ahead } = await openTownAheadOfItsHost();
        await town.pass(3_000);
        town.cutOff('carol', 'closed');
        await town.pass(3_000);
        town.bringBack('carol');
        await town.pass(4_000);
        expect(town.view('carol').match?.tick).toBe(ahead);
        await town.until('carol follows the host', () => (town.view('carol').match?.tick ?? 0) < ahead, 8_000);
    });
});
