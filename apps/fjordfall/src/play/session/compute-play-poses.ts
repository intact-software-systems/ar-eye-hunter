import type { Adventure } from '../../games/create-adventure.ts';
import type { CompanionMovement } from '../companions/travelling-companion.ts';
import { step } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import type { SoloFrame } from '../solo-play.ts';

interface PlayPoseInput {
    readonly directions?: ReadonlyMap<string, number>;
    readonly pulley?: SoloFrame['poses'][number]['pulley'];
    readonly objects: readonly PlayObject[];
    readonly solo: boolean;
    readonly adventure: Adventure | undefined;
    readonly companion: {
        readonly body: PlayObject;
        readonly waiting: boolean;
        readonly movement: CompanionMovement;
        readonly travelling: boolean;
    } | undefined;
    readonly tick: number;
    readonly completedTicks: number;
}

export function computePlayPoses(
    { objects, solo, adventure, companion, tick, completedTicks, pulley, directions }: PlayPoseInput
): SoloFrame['poses'] {
    const visible = solo && adventure && companion
        ? [...objects, companion.body]
        : objects;
    return visible.filter((object) => !object.broken && !(companion?.waiting && companion.body === object)).map((
        {
            box,
            elevation,
            hoist,
            item,
            flashTick,
            lit,
            animations,
            breach,
            swimTicks,
            flying,
            groundMetres,
            paintedTyres,
            routine,
            post,
            turn,
            cart
        }
    ) => ({
        id: item.id,
        x: box.x,
        z: box.z,
        yaw: box.yaw,
        ...(directions?.has(item.id) ? { beltDirection: directions.get(item.id) } : {}),
        ...(pulley?.id === item.id ? { pulley } : {}),
        ...(solo && turn ? { turnDegrees: turn.degrees, springs: turn.springs } : {}),
        ...(solo && (routine?.parcel || post) ? { parcel: routine?.parcel ?? post } : {}),
        ...(solo && (item.swimDesign || item.swim?.personality === 'Pulsing') ? { swimTicks } : {}),
        ...(solo && (item.travelDesign || paintedTyres)
            ? {
                travel: {
                    flying: flying ||
                        (companion?.body.item === item && companion.travelling &&
                            companion.movement === 'Fly'),
                    metres: groundMetres,
                    ...(cart ? { cart: cart.pose } : {})
                }
            }
            : {}),
        y: elevation,
        ...(hoist ? { hoist } : {}),
        animations: [...animations].map(([id, start]) => ({ id, start: completedTicks + start })),
        rx: computeSpin(item, tick, 'x'),
        rz: breach?.pitch ?? computeSpin(item, tick, 'z'),
        lit: lit || tick - flashTick < 15 ||
            (adventure === 'The Lost Lighthouse' && companion?.body.item === item)
    }));
}

function computeSpin(item: PlayObject['item'], tick: number, axis: 'x' | 'z') {
    const settings = item.abilities;
    return settings?.enabled.includes('Spin') && settings.axis === axis
        ? tick * step * settings.spin * Math.PI / 180
        : 0;
}
