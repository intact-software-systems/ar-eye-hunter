import { expect, it } from 'vitest';
import { standingLabel } from '../../../../apps/fjordfall/src/games/game-definition.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const treasure = instantiate(createWorld('series'), 'Treasure');
const game = { ...treasure.game!, rounds: 2, goal: 10 };
const world = { ...treasure, game };
const forward = { ...idleInput, move: 1 };
const step = 1 / 60;

it('finishes two rounds with a fresh start, a local score threshold and cumulative points', async () => {
    expect(validateWorld(world)).toEqual([]);
    const file = await readWorldFile(new File([JSON.stringify(world)], 'series.json'));
    const play = new SoloPlay(file.right!);
    let frame = play.advance(0, idleInput);
    expect(frame.game?.progress).toBe('Round 1 of 2 · 0 / 3');
    for (let i = 0; i < 90 && !frame.game?.result; i++) {
        frame = play.advance(step, forward);
    }
    expect(frame.game).toMatchObject({ result: 'solo won · Next round in 3', inventory: ['Amber'], scores: [{ name: 'solo', points: 10 }] });
    const wonAt = frame.tick;
    for (let i = 0; i < 179; i++) {
        frame = play.advance(step, idleInput);
    }
    expect(frame.game?.result).toBe('solo won · Next round in 1');
    frame = play.advance(step, idleInput);
    expect(frame.tick).toBe(wonAt + 180);
    expect(frame.camera.z).toBe(10);
    expect(frame.game).toMatchObject({ progress: 'Round 2 of 2 · 0 / 3', scores: [{ name: 'solo', points: 10 }], inventory: [], seconds: 90, result: '' });
    expect(frame.poses.every((pose) => !pose.lit)).toBe(true);
    expect(play.advance(step, idleInput).game?.result).toBe('');
    for (let i = 0; i < 300; i++) {
        frame = play.advance(step, forward);
    }
    expect(frame.game).toMatchObject({ result: 'solo won the series', scores: [{ name: 'solo', points: 20 }] });
    expect(new SoloPlay(world).advance(0, idleInput).game?.scores[0].points).toBe(0);
});

it('keeps room ticks monotonic, resets timer rules, and discards earlier delayed actions', () => {
    const first = {
        ...world.objects[0],
        rules: [
            { id: 'delay', trigger: 'Timer', seconds: 1, actions: [{ kind: 'Wait', target: 'self', seconds: 4 }, { kind: 'Open', target: 'self' }] },
            { id: 'bell', trigger: 'Timer', seconds: 2, actions: [{ kind: 'Play sound', target: 'self', sound: 'Bell' }] }
        ]
    } as const;
    const timed = { ...world, objects: [first, ...world.objects.slice(1)], game: { ...game, seconds: 1 } };
    const play = new SoloPlay(timed);
    const inputs = new Map([['a', idleInput], ['b', idleInput]]);
    for (let tick = 1; tick <= 301; tick++) {
        const frames = play.advanceRoom(step, inputs);
        for (const frame of frames.values()) {
            expect(frame.tick).toBe(tick);
            if (tick === 60) {
                expect(frame.game?.result).toBe('Time is up · Next round in 3');
            }
            if (tick === 240) {
                expect(frame.game?.progress).toBe('Round 2 of 2 · 0 / 3');
            }
            if (tick === 300) {
                expect(frame.game?.result).toBe('Series tied');
                expect(frame.poses[0].y).toBe(0);
            }
            expect(frame.sounds).toEqual([]);
        }
    }
});

it('keeps fixed step results identical across a round boundary at 30 and 60 Hz', () => {
    function run(rate: number) {
        const play = new SoloPlay(world);
        for (let i = 0; i < rate * 6; i++) {
            play.advance(1 / rate, forward);
        }
        return play.advance(0, idleInput);
    }
    const frame = run(30);
    expect(frame.game?.result).toBe('solo won the series');
    expect(frame).toEqual(run(60));
});

it('limits a series to one through nine whole rounds, keeping single-round files playable', async () => {
    for (const rounds of [0, -1, 1.1, 10, '3']) {
        const invalid = { ...world, game: { ...game, rounds } };
        expect((await readWorldFile(new File([JSON.stringify(invalid)], 'bad.json'))).left).toBeTruthy();
    }
    expect(validateWorld(treasure)).toEqual([]);
    expect(new SoloPlay(treasure).advance(0, idleInput).game?.progress).toBe('0 / 3');
});

it('keeps the camera usable after the series even when the player finishes inside a gem', () => {
    const play = new SoloPlay(world);
    for (let i = 0; i < 350; i++) {
        play.advance(step, forward);
    }
    const before = play.advance(0, idleInput);
    const after = play.advance(step, { ...idleInput, move: -1 });
    expect(after.camera.z).toBeGreaterThan(before.camera.z);
    expect(after.game?.result).toBe('solo won the series');
    expect(after.game?.scores).toEqual(before.game?.scores);
});

it('does not award a solo series for two timeouts', () => {
    const play = new SoloPlay({ ...world, game: { ...game, seconds: 1 } });
    for (let i = 0; i < 300; i++) {
        play.advance(step, idleInput);
    }
    expect(play.advance(0, idleInput).game?.result).toBe('Time is up');
});

it('shows no rank for a guest joining between rounds and ranks them at the restart', () => {
    const play = new SoloPlay(world);
    const inputs = new Map([['host', forward]]);
    for (let i = 0; i < 90; i++) {
        play.advanceRoom(step, inputs);
    }
    inputs.set('guest', idleInput);
    const guest = play.advanceRoom(step, inputs).get('guest')!.game!;
    expect(standingLabel(guest)).not.toContain('Place 0');
    expect(standingLabel(guest)).toContain('Round 1 of 2');
    for (let i = 0; i < 150; i++) {
        play.advanceRoom(step, inputs);
    }
    expect(standingLabel(play.advanceRoom(step, inputs).get('guest')!.game!)).toContain('Place 2');
});
