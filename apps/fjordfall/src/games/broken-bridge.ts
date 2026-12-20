import { starter } from '../drawing/guide/starters.ts';
import { wholeCreation } from '../parts/animation/animation-track.ts';
import { transportClip } from '../parts/transport/transport-clip.ts';
import { defaultBehavior } from '../play/autonomy.ts';
import type { PlayObject } from '../play/play-object.ts';
import { createTerrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import type { GameStatus } from './game-definition.ts';

const parcelId = 'bridge-parcel';
const beaconId = 'bridge-beacon';

export function isBrokenBridge(world: FjordWorld) {
    return !world.game && world.objects.some((item) => item.id === parcelId) &&
        world.objects.some((item) => item.id === beaconId);
}

function onGold(x: number, z: number) {
    return x >= -2 && x < 2 && z >= -7 && z < -3;
}

export function bridgeTerrain() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -12; x < 12; x++) {
        for (let z = -7; z < 9; z++) {
            if (z >= -2 && z < 4) {
                edits[[x, -1, z].join(',')] = 'Water';
                edits[[x, -2, z].join(',')] = 'Water';
            }
            else if (x >= -2 && x < 2) {
                edits[[x, -1, z].join(',')] = onGold(x, z) ? 'Sand' : 'Wood';
            }
        }
    }
    return { ...createTerrain('Fjordfall', 256, 174), dayCycleMinutes: 2 as const, edits };
}

export function goldArch(world: FjordWorld): WorldObject {
    return {
        ...createObject(world, beaconId, { x: 0, z: -7 }),
        name: 'Gold arch',
        sketch: starter([
            '       YY',
            '      YYYY',
            '     YYYYYY',
            'YYYYYYYYYYYYYYYY',
            'YW            WY',
            'YW            WY',
            'YW            WY',
            'YW            WY',
            'YW            WY',
            'YW            WY',
            'YY            YY'
        ]),
        scale: 1,
        solid: false
    };
}

export function brokenBridge(world: FjordWorld, ride: WorldObject): FjordWorld {
    const clip = transportClip({ kind: 'Gripper', axis: 'z', distance: -60, rise: 40 });
    const { cargo, ...flyer } = ride;
    const parts = ride.parts?.filter((part) => !part.whole).map((part) => {
        if (!part.clip?.transport) {
            return part;
        }
        const { clip, ...design } = part;
        return { ...design, ability: 'Manual' as const };
    }) ?? [];
    let id = 'bridge-hook';
    while (parts.some((part) => part.id === id)) {
        id += '-';
    }
    const arch = goldArch(world);
    const hook = { ...wholeCreation(ride), id, clip };
    return {
        ...world,
        terrain: bridgeTerrain(),
        objects: [
            { ...flyer, height: 1.8, parts: [...parts, hook] },
            {
                ...createObject(world, parcelId, { x: 0, z: 7 }),
                name: 'Parcel',
                scale: .5,
                sketch: starter(['  R R  ', 'YYYYYYY', 'RRRWRRR', 'YYYWYYY', 'YYYWYYY', 'YYYWYYY']),
                cargo: 'Lift'
            },
            {
                ...arch,
                behavior: { ...defaultBehavior(arch), kind: 'React' }
            }
        ]
    };
}

// This sandbox keeps normal invention physics. Only the original parcel can score.
export class BridgeDelivery {
    private delivered = false;
    private departed: boolean;

    static start(objects: ReadonlyMap<string, PlayObject>) {
        const parcel = objects.get(parcelId);
        if (parcel) {
            return new BridgeDelivery(parcel);
        }
    }

    private readonly parcel: PlayObject;
    private constructor(parcel: PlayObject) {
        this.parcel = parcel;
        this.departed = !this.overPlatform();
    }

    private overPlatform() {
        const { x, z } = this.parcel.box;
        return onGold(x, z);
    }

    advance() {
        const parcel = this.parcel;
        if (!this.overPlatform()) {
            this.departed = true;
        }
        else if (
            this.departed && !parcel.broken && !parcel.carrier && !parcel.heldBy && Math.abs(parcel.bottom) < 1e-6
        ) {
            this.delivered = true;
        }
    }

    status(): GameStatus {
        const progress = this.delivered ? 'Across the broken bridge' : this.overPlatform()
            ? 'Over the gold platform'
            : this.parcel.carrier
            ? 'Aim for the gold platform'
            : 'Deliver Parcel to gold';
        return {
            result: this.delivered ? 'solo won' : '',
            progress,
            instruction: 'Release the parcel on the golden sand. Or edit the world to build another solution.',
            seconds: 0,
            place: 0,
            inventory: [],
            scores: []
        };
    }
}
