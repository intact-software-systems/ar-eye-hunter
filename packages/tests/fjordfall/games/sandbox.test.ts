import { expect, it } from 'vitest';
import { instantiate, templates } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

it('starts an editable island playground with no game limits and a working springboard', async () => {
    expect(templates).toContain('Sandbox');
    const original = instantiate(createWorld('island'), 'Race');
    const source = { ...original, name: 'My world', sketch: { ...original.sketch, overrides: { 0: 3 } } };
    const world = instantiate(source, 'Sandbox');
    expect(world.game).toBeUndefined();
    expect(world.name).toBe(source.name);
    expect(world.sketch).toEqual(source.sketch);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(validateWorld(world)).toEqual([]);
    expect(source.game?.objectives).toHaveLength(3);
    expect(world.objects.flatMap((item) => item.abilities?.enabled ?? [])).toEqual(expect.arrayContaining(['Drive', 'Fly', 'Bounce']));
    const imported = await readWorldFile(new File([JSON.stringify(world)], 'playground.json'), 'copy');
    expect(imported.right).toEqual({ ...world, id: 'copy' });
    const play = new SoloPlay(imported.right!);
    const start = play.advance(0, idleInput);
    expect(start.game).toBeUndefined();
    let high = start.camera.y;
    for (let i = 0; i < 150; i++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        high = Math.max(frame.camera.y, high);
    }
    expect(high).toBeGreaterThan(start.camera.y + .5);
});

for (const ability of ['Fly', 'Drive'] as const) {
    it('frames the ' + ability + ' starter on a portrait phone and lets the player take control', () => {
        const world = instantiate(createWorld('sandbox'), 'Sandbox');
        const vehicle = world.objects.find((item) => item.abilities?.enabled.includes(ability))!;
        const box = computeFootprint(vehicle);
        const play = new SoloPlay(world);
        const aspect = 390 / 844;
        const { camera } = play.advance(0, { ...idleInput, aspect });
        const halfWidth = (camera.z - box.z - box.depth / 2) * Math.tan(verticalFovDegrees * Math.PI / 360) * aspect;
        expect.soft(Math.abs(camera.x - box.x) + box.width / 2).toBeLessThan(halfWidth * .94);
        for (const edge of [-1, 1]) {
            const x = Math.floor(box.x + edge * box.width / 2);
            const z = Math.floor(box.z + box.depth / 2);
            expect(terrainCell(world.terrain!, { x, y: 0, z })).toBe('Air');
        }
        play.restoreWalk({ x: box.x, z: box.z + box.depth / 2 + 1, yaw: 0, pitch: 0, thirdPerson: false });
        const frame = play.advance(1 / 60, { ...idleInput, interact: true });
        expect(frame.occupied).toBe(vehicle.id);
        for (let i = 0; i < 60; i++) {
            play.advance(1 / 60, { ...idleInput, lift: 1, move: 1 });
        }
        const pose = play.advance(0, idleInput).poses.find((item) => item.id === vehicle.id)!;
        if (ability === 'Fly') {
            expect(pose.y).toBeGreaterThan(2);
        }
        else {
            expect(pose.x).toBeGreaterThan(box.x + 1);
        }
    });
}

it('follows the shell song through the hill and retraces it to the harbour without a ride', () => {
    const world = instantiate(createWorld('sandbox'), 'Sandbox');
    const play = new SoloPlay(world);
    function walk(move: number) {
        const notes: string[] = [];
        const prompts = new Set<string>();
        for (let i = 0; i < 510; i++) {
            const frame = play.advance(1 / 60, { ...idleInput, move });
            prompts.add(frame.prompt);
            notes.push(...frame.sounds);
        }
        return { notes, prompts };
    }
    const outward = walk(1);
    expect(play.walkingView()?.z).toBeCloseTo(-24);
    expect(play.advance(0, idleInput).camera.y).toBeCloseTo(1.6);
    expect(terrainCell(world.terrain!, { x: 0, y: 4, z: -24 })).toBe('Rock');
    expect(outward.prompts).toContain('Interact with Singing Cove');
    expect(outward.notes).toEqual(['Song CEG', 'Song DGA', 'Song EGA', 'Song GEC', 'Song AEG']);
    const home = walk(-1);
    expect(home.notes).toEqual(outward.notes.reverse());
    expect(home.prompts).toContain('Interact with Shell Harbour');
    expect(play.walkingView()?.z).toBeCloseTo(10);
});
