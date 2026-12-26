import { expect, it } from 'vitest';

import { littleFjordVillage, villagePlank } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { applyAction } from '../../../../apps/fjordfall/src/play/actions/apply-action.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { blocked, blocksTransition } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { SimulationState } from '../../../../apps/fjordfall/src/play/session/simulation-state.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { supportedDeck } from '../../../../apps/fjordfall/src/play/village/village-walk.ts';
import { SELF } from '../../../../apps/fjordfall/src/rules/object-rule.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

function day() {
    const world = littleFjordVillage('day');
    expect(validateWorld(world)).toEqual([]);
    const session = new SimulationState(world);
    const player = new Participant('solo', { point: { x: 0, z: 6, width: .5, depth: .5, yaw: 0 }, floor: 0 });
    const village = session.village!;
    function walk(x: number, z: number, altitude = 0) {
        player.pedestrian = { ...player.pedestrian, x, z };
        player.altitude = altitude;
        return village.advance(player, ++session.tick);
    }
    return { session, player, walk };
}
it('finds a friend at height, then needs a safe landing', () => {
    const { walk } = day();
    expect(walk(-4, -4)).toContain('tree');
    expect(walk(-4, -4, 2.5)).toContain('land');
    expect(walk(-4, -5, 1)).toBeUndefined();
    expect(walk(-4, -5)).toContain('safe');
});
it('accepts a friend lowered by machinery instead of climbing', () => {
    const { session, walk } = day();
    const owl = session.byId.get('tree-owl')!;
    owl.placementHeight = 0;
    owl.box = { ...owl.box, x: -3, z: -5 };
    expect(walk(-2, -5)).toContain('safe');
});
it('waits for a dry arrival, including a route around the water', () => {
    const { walk } = day();
    expect(walk(0, 3)).toContain('market');
    expect(walk(0, 1)).toBeUndefined();
    expect(walk(0, -4, 1)).toBeUndefined();
    expect(walk(0, -4)).toContain('Across');
});
it('hears a personal bell only near the giant', () => {
    const { session, player, walk } = day();
    const source = session.byId.get('workshop')!;
    function ring() {
        applyAction(session, { player, source, action: { kind: 'Play sound', target: SELF, sound: 'Bell' } });
    }
    ring();
    walk(0, 6);
    const giant = session.byId.get('sleeping-giant')!;
    expect(giant.lit).toBe(false);
    source.box = { ...source.box, x: 4, z: -5 };
    ring();
    expect(walk(0, 6)).toContain('awake');
    expect(giant.lit).toBe(true);
});
it('finds the hare by scouting and returns to the workshop', () => {
    const { walk } = day();
    expect(walk(-7, -8, 3)).toContain('hare');
    expect(walk(5, 5)).toContain('home');
});

it('accepts a flying rescue and waits for dry land before letting go', () => {
    const { session, player, walk } = day();
    const ride = session.byId.get('mail-boat')!;
    player.driver = ride;
    ride.box = { ...ride.box, x: -4, z: -4 };
    ride.altitude = 2.4 - ride.floor;
    expect(walk(0, 0)).toContain('land');
    ride.box = { ...ride.box, x: 0, z: 1 };
    ride.altitude = -ride.floor;
    expect(walk(0, 0)).toBeUndefined();
    ride.box = { ...ride.box, x: -3, z: -5 };
    expect(walk(0, 0)).toContain('safe');
});
it('does not claim the giant woke from a light switch alone', () => {
    const { session, walk } = day();
    session.byId.get('sleeping-giant')!.lit = true;
    expect(walk(0, 6)).toBeUndefined();
});
it('allows a detour from the bank and ignores broken landmarks', () => {
    const { walk, session } = day();
    walk(6, 6);
    const market = session.byId.get('market')!;
    market.broken = true;
    expect(walk(0, -4)).toBeUndefined();
    market.broken = false;
    expect(walk(0, -4)).toContain('Across');
});

it('lets the explorer walk across the same low deck as the basket', () => {
    const village = littleFjordVillage('walk');
    const world = { ...village, objects: [...village.objects, villagePlank(village)] };
    const play = new SoloPlay(world);
    const messages = new Set<string>();
    for (let i = 0; i < 120; i++) {
        const frame = play.advance(1 / 30, { ...idleInput, move: 1 });
        messages.add(frame.message);
    }
    expect(play.walkingView()?.z).toBeLessThan(-3);
    expect([...messages].some((message) => message.includes('Across'))).toBe(true);
});

it('refuses to lift a span beneath a visitor and drops support immediately when open', () => {
    const village = littleFjordVillage('lift');
    const session = new SimulationState({ ...village, objects: [...village.objects, villagePlank(village)] });
    const deck = session.walkingDeck!;
    const point = { x: .6, z: 1, yaw: 0, width: .64, depth: .64 };
    expect(supportedDeck(point, deck)).toBe(deck);
    expect(blocksTransition(deck.body, { ...session.space(), walkers: [{ ...point, elevation: deck.top }] }, true)).toBe(true);
    deck.body.open = true;
    expect(supportedDeck(point, deck)).toBeUndefined();
    expect(blocked(point, { ...session.space(), walkingFrom: { ...point, z: 2.5 } }, false)).toBe(true);
});
