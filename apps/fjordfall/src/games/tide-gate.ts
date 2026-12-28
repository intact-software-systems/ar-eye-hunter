import { jsonEquals } from '@shared/repository/state-utils.ts';
import { starter } from '../drawing/guide/starters.ts';
import { gateLift } from '../play/physics/play-space.ts';
import type { PlayFrame, SoloPlay } from '../play/solo-play.ts';
import { SELF, type ObjectRule } from '../rules/object-rule.ts';
import type { TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, replaceObject, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { miniatureCopy } from '../world/miniature-copy.ts';

const gate = { id: 'tide-gate', x: 9, z: 3 } as const;
const button = 'tide-switch';
const mount = { x: 7.42, z: 3.38 };

export type GateAction = 'Make a switch' | 'Tide gate help' | 'Keep open' | 'Reset gate';

function signal(raised: boolean): ObjectRule {
    return {
        id: 'signal',
        trigger: 'Interact',
        actions: [
            { kind: raised ? 'Flash lights' : 'Open', target: gate.id },
            { kind: 'Flash lights', target: SELF },
            { kind: 'Play sound', target: SELF, sound: 'Bell' }
        ]
    };
}

export function keySignal(raised: boolean): ObjectRule {
    return {
        ...signal(raised),
        trigger: 'Proximity',
        radius: 3,
        condition: { kind: 'Has item', name: 'Key' }
    };
}

export function tideGate(world: FjordWorld) {
    const door = world.objects.find((item) => item.id === gate.id);
    const raised = door?.height === gateLift;
    if (!door || door.x !== gate.x || door.z !== gate.z || (!raised && door.height) || world.game) {
        return;
    }
    const device = world.objects.find((item) => item.id === button);
    return {
        action(play: SoloPlay, frame: PlayFrame): GateAction | undefined {
            const player = play.walkingView();
            if (!player || Math.hypot(player.x - mount.x, player.z - mount.z) > 2.95) {
                return;
            }
            if (raised) {
                return 'Reset gate';
            }
            if (!device) {
                return 'Make a switch';
            }
            const live = frame.poses.find((pose) => pose.id === gate.id);
            return live?.y === gateLift ? 'Keep open' : 'Tide gate help';
        },
        connect(source: WorldObject): FjordWorld | undefined {
            if (device || raised) {
                return;
            }
            const base = createObject(world, button, mount);
            const miniature = miniatureCopy(base, source, 10);
            const { item } = miniature;
            const height = 1.32 - miniature.height / 2;
            const copy = { ...item, name: 'Tide switch', height, solid: false, turns: 1, rules: [signal(false)] };
            return { ...world, objects: [...world.objects, copy] };
        },
        changeHeight(keep: boolean): FjordWorld | undefined {
            if (raised === keep) {
                return;
            }
            const { height, ...lowered } = door;
            const changed = replaceObject(world, keep ? { ...door, height: gateLift } : lowered);
            // The saved switch rings the bell without raising the gate twice. Leave player edits intact.
            if (!device) {
                return changed;
            }
            const original = signal(raised);
            const rules = device.rules.map((rule) => {
                if (jsonEquals(rule, original)) {
                    return signal(keep);
                }
                return jsonEquals(rule, keySignal(raised)) ? keySignal(keep) : rule;
            });
            return replaceObject(changed, { ...device, rules });
        }
    };
}

export function withTideGate(world: FjordWorld): FjordWorld {
    const terrain = world.terrain!;
    const edits: Record<string, TerrainMaterial> = { ...terrain.edits };
    for (let x = 9; x < 16; x++) {
        for (let z = 1; z < 5; z++) {
            for (let y = -3; y < 0; y++) {
                edits[[x, y, z].join(',')] = z === 1 || z === 4 ? 'Wood' : 'Water';
            }
        }
    }
    for (const z of [1, 4]) {
        for (let y = 0; y <= 3; y++) {
            edits[[9, y, z].join(',')] = 'Rock';
        }
    }
    const door = starter([
        '   YYY   ',
        'YYWWWWWYY',
        'NYYYYYYYN',
        'NBBBBBBBN',
        'NBBBWBBBN',
        'NBBWYWBBN',
        'NBWYYYWBN',
        'NBBYYYBBN',
        'NBBYYYBBN',
        'NBBBBBBBN',
        'NYYYYYYYN'
    ]);
    return {
        ...world,
        terrain: { ...terrain, edits },
        objects: [...world.objects, {
            ...createObject(world, gate.id, { x: gate.x, z: gate.z }),
            name: 'Tide gate',
            turns: 1,
            sketch: { ...door, depth: 5 },
            scale: .75
        }]
    };
}
