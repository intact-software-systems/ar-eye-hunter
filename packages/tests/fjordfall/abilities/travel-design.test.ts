import { expect, it } from 'vitest';

import { defaults, setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { proposeTravel, withTravelPart } from '../../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { wholeCreation } from '../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const drawing = createObject(world, 'drawing', { x: 0, z: 0 });
const missingPart = { asset: 'other', revision: '2', tint: 123 };

it('previews wings and wheels together without replacing the drawing, animated parts or custom settings', () => {
    const original = {
        ...drawing,
        speed: 13,
        parts: [{ ...wholeCreation(drawing), id: 'swing', clip: createClip('Swing', 'z', 1) }],
        abilities: { ...defaults, enabled: ['Light up'] as const, horn: false, lights: false }
    };
    const before = structuredClone(original);
    const flying = proposeTravel(world, original, 'Fly');
    if (typeof flying === 'string') {
        throw Error(flying);
    }
    expect(flying.travelDesign).toMatchObject({ version: 1, wings: { asset: 'feather-wing' } });
    const berry = { ...flying.travelDesign!.wings!, tint: 0xff3399 };
    const painted = withTravelPart(flying, 'wings', berry);
    const both = proposeTravel(world, painted, 'Drive');
    expect(both).toMatchObject({
        ...original,
        abilities: { ...original.abilities, enabled: ['Light up', 'Fly', 'Drive'] },
        travelDesign: { version: 1, wings: berry, wheels: { asset: 'spoke-wheel' } }
    });
    expect(original).toEqual(before);
    expect(painted.travelDesign).toEqual({ version: 1, wings: berry });
});

it('removes missing artwork without an ability and leaves wheels off when reopening Drive', () => {
    const marked = { ...drawing, travelDesign: { version: 1 as const, wheels: missingPart } };
    expect(proposeTravel(world, marked, 'Drive')).toMatchObject({ travelDesign: marked.travelDesign });
    expect(withTravelPart(marked, 'wheels', undefined)).toStrictEqual(drawing);
    const active = setAbility(marked, 'Drive', true);
    const both = withTravelPart(active, 'wings', missingPart);
    expect(withTravelPart(both, 'wings', undefined)).toStrictEqual(active);
    const bare = withTravelPart(active, 'wheels', undefined);
    expect(proposeTravel(world, bare, 'Drive')).toStrictEqual(bare);
});

it('requires a conflicting movement to be removed before offering a pilot', () => {
    expect(proposeTravel(world, setAbility(drawing, 'Float', true), 'Fly')).toMatch(/Float/);
    expect(proposeTravel(world, setAbility(drawing, 'Follow', true), 'Drive')).toMatch(/Follow/);
});
