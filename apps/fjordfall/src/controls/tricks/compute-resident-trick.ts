import {
    abilityConflict,
    controlsMotion,
    setAbility
} from '../../abilities/ability.ts';
import { applyRecipe } from '../../abilities/recipes/motion-recipe.ts';
import { proposeTravel, withTravelPart } from '../../abilities/travel/travel-design.ts';
import { travelParts } from '../../abilities/travel/travel-parts.ts';
import { hiddenSupport } from '../../drawing/block-mount.ts';
import { exposedFaces } from '../../drawing/exposed-faces.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import { fishProfile } from '../../drawing/forms/fish-profile.ts';
import { defaultBehavior } from '../../play/autonomy.ts';
import { resolveSwimHeading } from '../../play/swimming/resolve-swim-heading.ts';
import { resolvedActions, SELF } from '../../rules/object-rule.ts';
import { stripedFin } from '../../scene/creations/striped-fin.ts';
import { resolveSwimFit } from '../../swimming/prepare-island.ts';
import type { ResidentName } from '../../terrain/residents.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';

interface FinMount {
    readonly address: number;
    readonly heading: 'Left' | 'Right';
}

interface ResidentTrickInput {
    readonly name: Exclude<ResidentName, 'Pip'>;
    readonly source: WorldObject;
    readonly world: FjordWorld;
    readonly alternate: boolean;
}

export function computeResidentTrick({ name, source, world, alternate }: ResidentTrickInput): WorldObject | string {
    const conflict = movementConflict(source, name);
    if (conflict) {
        return conflict;
    }
    switch (name) {
        case 'Skim':
            return computeSwimmer(source, alternate, world);
        case 'Glim':
            if (source.abilities?.enabled.includes('Light up')) {
                return 'This creation already lights up. Try a different drawing.';
            }
            return { ...source, behavior: { ...defaultBehavior(source), kind: 'React', range: alternate ? 6 : 4 } };
        case 'Tumble':
            if (source.parts?.some((part) => part.id === 'tumble-hop')) {
                return 'This drawing already has a hop.';
            }
            return applyRecipe({
                world,
                item: source,
                recipe: { kind: 'Walk', distance: 3, speed: alternate ? 4 : 2, direction: 'Right' },
                trackId: 'tumble-hop',
                destination: ''
            });
        case 'Bramble': {
            if (source.travelDesign?.wheels) {
                return 'This creation already has wheels. Try a different drawing.';
            }
            const cart = setAbility(source, 'Pick up', true);
            return abilityConflict(cart) ||
                withTravelPart(cart, 'wheels', {
                    ...travelParts.wheels,
                    tint: alternate ? 0xff3399 : travelParts.wheels.tint
                });
        }
        case 'Kite':
            return computeWingedCart(source, world, alternate);
    }
}

function computeWingedCart(source: WorldObject, world: FjordWorld, alternate: boolean): WorldObject | string {
    if (source.travelDesign?.wings) {
        return 'This creation already has wings. Try a different drawing.';
    }

    const cart = proposeTravel(world, source, 'Drive');
    if (typeof cart === 'string') {
        return cart;
    }
    const flying = proposeTravel(world, cart, 'Fly');
    if (typeof flying === 'string' || !alternate) {
        return flying;
    }
    return withTravelPart(flying, 'wings', { ...travelParts.wings, tint: 0xffbf52 });
}

function movementConflict(source: WorldObject, name: ResidentTrickInput['name']) {
    const enabled = source.abilities?.enabled ?? [];
    if (
        source.behavior || source.swim ||
        enabled.some((ability) =>
            controlsMotion(ability) || ['Pick up', 'Move', 'Follow', 'Spin', 'Open and close'].includes(ability)
        )
    ) {
        return 'This creation already moves or reacts. Try a different drawing.';
    }
    for (const action of resolvedActions(source)) {
        if (action.target !== SELF && action.target !== source.id) {
            continue;
        }
        if (
            ['Drive', 'Pick up', 'Toggle open', 'Open', 'Close'].includes(action.kind) ||
            (name === 'Glim' && action.kind === 'Light up')
        ) {
            return 'A rule already controls this creation. Try a different drawing.';
        }
    }
    return '';
}

function computeSwimmer(source: WorldObject, alternate: boolean, world: FjordWorld): WorldObject | string {
    if (source.swimDesign?.fin || source.height) {
        return 'Choose a drawing without a fin or raised placement.';
    }
    const face = resolveFinMount(source);
    if (!face) {
        return 'Choose a drawing with room for a tail fin.';
    }
    const fin = { ...stripedFin, face: face.address, flip: false, tint: 0x41e3d1 };
    const model = applyRecipe({
        world,
        item: source,
        trackId: '',
        destination: '',
        recipe: {
            kind: 'Swim',
            speed: 2,
            nearby: true,
            radius: 6,
            personality: alternate ? 'Playful' : 'Curious',
            schedule: { activeSeconds: 8, restSeconds: 3 }
        }
    });
    if (typeof model === 'string') {
        return model;
    }
    const fit = resolveSwimFit(world, model);
    if (!fit) {
        return 'No clear water for this swimmer. Try a smaller drawing.';
    }
    return {
        ...model,
        ...fit.sites[0].water,
        scale: fit.scale,
        swimDesign: { version: 1, heading: face.heading, fin }
    };
}

function resolveFinMount(source: WorldObject): FinMount | undefined {
    const volume = computeVolume(source.sketch);
    const heading = resolveSwimHeading(source, fishProfile(source.sketch, volume));
    const side = heading === 'Left' ? 1 : 0;
    let face: number | undefined;
    let best = Infinity;
    for (const exposed of exposedFaces(volume.cells)) {
        if (exposed.face !== side) {
            continue;
        }
        const address = exposed.i * 6 + side;
        if (hiddenSupport(source, address) || address === source.faceDesign?.face) {
            continue;
        }
        const row = Math.floor(exposed.i % AREA / GRID_SIZE);
        const layer = Math.floor(exposed.i / AREA);
        const edge = heading === 'Left' ? volume.maxX : volume.minX;
        const distance = Math.hypot(
            2 * (exposed.i % GRID_SIZE - edge),
            row - (volume.minRow + volume.maxRow) / 2,
            layer - (volume.minZ + volume.maxZ) / 2
        );
        if (distance < best) {
            face = address;
            best = distance;
        }
    }
    if (face === undefined) {
        return;
    }
    return { address: face, heading };
}
