// @vitest-environment happy-dom
import { expect, it, onTestFinished } from 'vitest';

import { TownMatchPresentation } from '../../../apps/grumpy-town/src/match/presentation/town-match-presentation.ts';
import { SimulatedTown } from './simulated-town.ts';

const FRAME_MS = 100;

it('moves the figure of a player that follows the host back to an earlier moment of the running round', async () => {
    const players = ['zoe', 'alice', 'bob', 'carol'];
    const town = new SimulatedTown('zoe');
    onTestFinished(() => town.stop());
    for (const player of players) {
        town.open(player);
    }
    await town.host('zoe');
    await town.until('one lobby', () => players.every((player) => town.view(player).match?.members.length === players.length), 10_000);
    for (const player of players) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    await town.until('all are ready', () => town.view('zoe').match?.members.every((member) => member.ready) === true, 10_000);
    await town.act('zoe', { kind: 'start' });
    await town.until('all play', () => players.every((player) => town.view(player).match?.phase === 'playing'), 10_000);
    await town.pass(5_000);

    town.cutOff('alice', 'silent');
    town.cutOff('bob', 'silent');
    await town.pass(17_000);
    town.cutOff('zoe', 'silent');
    town.cutOff('carol', 'silent');
    town.bringBack('alice');
    town.bringBack('bob');
    await town.until('alice hosts', () => town.view('alice').isDirector, 20_000);
    await town.until('alice and bob play on', () => ['alice', 'bob'].every((player) => !town.view(player).recovering), 20_000);
    const ahead = town.view('carol').match?.tick ?? 0;
    expect(ahead).toBeGreaterThan(town.view('alice').match?.tick ?? 0);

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
    town.bringBack('carol');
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
