import { expect, it } from 'vitest';
import { companionGuide } from '../../../../apps/fjordfall/src/games/companion-guide.ts';
import { GameSession } from '../../../../apps/fjordfall/src/games/game-session.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/play-space.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('reports the first Rescue objective without awarding points or giving the player a trout', () => {
    const world = instantiate(createWorld('test'), 'Rescue');
    const game = new GameSession(world.game!, world.objects);
    const player = new Participant('solo', { point: walkingFootprint({ x: 0, z: 7 }), floor: 0 });
    game.syncPlayers([player]);
    expect(game.nextObjective(player)).toBe('marker-0');
    expect(game.status(player, 0).inventory).toEqual([]);
    expect(game.status(player, 0).scores[0].points).toBe(0);
});

const ride = { id: 'ride', x: 0, y: 0, z: 7 };
const trout = { id: 'marker-0', x: 0, y: 0, z: 3.5 };
const rocks = { id: 'marker-2', x: 3, y: 0, z: -3 };

it('guides toward the live Rescue marker as I turn, climb and pass it', () => {
    const guide = { target: trout.id, poses: [trout, rocks], origin: ride, yaw: 0, hazard: rocks.id };
    expect(companionGuide(guide)).toBe('Trout · Ahead · 4 m');
    expect(companionGuide({ ...guide, yaw: Math.PI / 2 })).toContain('Right');
    expect(companionGuide({ ...guide, yaw: -Math.PI / 2 })).toContain('Left');
    expect(companionGuide({ ...guide, yaw: Math.PI })).toContain('Turn around');
    expect(companionGuide({ ...guide, origin: { ...ride, y: 5 } })).toContain('Descend');
    expect(companionGuide({ ...guide, poses: [] })).toBeUndefined();
});

it('warns on approach to the actual rocks and clears the warning after passing them', () => {
    const shelter = { id: 'marker-3', x: 0, y: 0, z: -8 };
    const guide = { target: shelter.id, poses: [shelter, rocks], origin: { ...ride, z: 0 }, yaw: 0, hazard: rocks.id };
    expect(companionGuide(guide)).toContain('Rocks on right');
    expect(companionGuide({ ...guide, origin: { ...ride, z: -5 } })).toBe('Shelter · Ahead · 3 m');
    expect(companionGuide({ ...guide, poses: [shelter, { ...rocks, x: -2 }] })).toContain('Rocks on left');
});
