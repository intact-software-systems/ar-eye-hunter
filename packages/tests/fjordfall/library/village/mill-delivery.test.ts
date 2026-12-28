import { expect, it } from 'vitest';

import { createMillDelivery } from '../../../../../apps/fjordfall/src/library/village/create-mill-delivery.ts';
import { createWorkshop } from '../../../../../apps/fjordfall/src/library/village/create-workshop.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { ResidentSite } from '../../../../../apps/fjordfall/src/scene/residents/resident-site.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

it.each(['Blank world', 'Grasslands', 'Fjordfall', 'cove', 'workshop'] as const)(
    'delivers a parcel across the gap and rings once at the receiving window in %s',
    (landscape) => {
        const terrain = landscape === 'cove' ? undefined : createTerrain(landscape === 'workshop' ? 'Grasslands' : landscape, 256, 715);
        const world = { ...createWorld('home'), terrain };
        let next = 0;
        const nextId = () => String(++next);
        const original = landscape === 'workshop' ? createWorkshop(world, nextId) : world;
        if (typeof original === 'string') {
            throw new Error(original);
        }
        const built = createMillDelivery(original, nextId);
        if (typeof built === 'string') {
            throw new Error(built);
        }
        const restored = inspectWorld(JSON.parse(JSON.stringify(built)));
        expect(restored.issues).toEqual([]);
        expect(restored.world!.objects.slice(0, original.objects.length)).toEqual(original.objects);
        const additions = restored.world!.objects.slice(original.objects.length);
        const parcel = additions.find((item) => item.cargo)!;
        const windows = additions.filter((item) => item.villagePart === 'Window').sort((a, b) => a.x - b.x);
        expect(Math.abs(parcel.x - windows[0].x)).toBeLessThan(1.5);
        const play = new SoloPlay(restored.world!);
        if (landscape === 'workshop') {
            const frame = play.advance(0, idleInput);
            expect(new ResidentSite(restored.world!).resolveSite(frame.poses)).toBeDefined();
        }
        const sounds = [];
        let crossed = false;
        for (let tick = 0; tick < 420; tick++) {
            const frame = play.advance(1 / 60, idleInput);
            const x = frame.poses.find((pose) => pose.id === parcel.id)!.x;
            if (Math.abs(x - (windows[0].x + windows[1].x) / 2) < .1) {
                crossed = true;
            }
            if (frame.sounds.includes('Bell')) {
                expect(crossed).toBe(true);
                expect(Math.abs(windows[1].x - x)).toBeLessThan(1.5);
            }
            sounds.push(...frame.sounds);
        }
        expect(sounds).toEqual(['Bell']);
    }
);
