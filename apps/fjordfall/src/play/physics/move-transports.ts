import type { PlayObject } from '../play-object.ts';
import {
    acquireGrips,
    carry,
    running
} from './gripper.ts';
import type { PlaySpace } from './play-space.ts';
import { availableCargo } from './sweep.ts';
import {
    inContact,
    rotateOffset,
    type Tool
} from './transport-contact.ts';
import { moveParcel, releaseParcel } from './transport-motion.ts';

export function moveTransports(space: PlaySpace, tick: number) {
    // Grippers claim loads at rest before any belt can move them. New deliveries join belts next tick.
    let message = acquireGrips(space, tick);
    const moved = new Set<PlayObject>();
    for (const machine of space.objects) {
        for (const tool of machine.tools) {
            if (tool.clip.transport?.kind !== 'Conveyor') {
                continue;
            }
            const start = running(machine, tool, space);
            if (start === undefined) {
                continue;
            }
            const parcel = advanceBelt({ machine, tool, space, moved });
            if (parcel && (tick === start || tick === 1)) {
                message ??= 'Conveying ' + parcel.item.name;
            }
        }
    }
    for (const cargo of space.objects) {
        if (cargo.grip) {
            carry(cargo, space, tick);
        }
        else if (cargo.settling) {
            cargo.settling = false;
            if (availableCargo(cargo, space)) {
                releaseParcel(cargo, space);
            }
        }
    }
    return message;
}

interface BeltStep {
    readonly machine: PlayObject;
    readonly tool: Tool;
    readonly space: PlaySpace;
    readonly moved: Set<PlayObject>;
}

function advanceBelt({ machine, tool, space, moved }: BeltStep) {
    // The tread wraps. Cargo advances continuously at its signed speed across the fixed deck.
    const [x, , z] = tool.clip.keys[1].translation;
    const scale = tool.unit / (tool.clip.duration * 60);
    const delta = rotateOffset(machine.box.yaw, x * scale, z * scale);
    let parcel;
    for (const cargo of space.objects) {
        if (
            !cargo.item.cargo || cargo === machine || moved.has(cargo) || !inContact(machine, tool, cargo) ||
            !availableCargo(cargo, space)
        ) {
            continue;
        }
        moved.add(cargo);
        const destination = { x: cargo.box.x + delta.x, z: cargo.box.z + delta.z, bottom: cargo.bottom };
        if (moveParcel(cargo, destination, space)) {
            space.machineTrial?.convey(machine, cargo);
            parcel = cargo;
        }
        if (!inContact(machine, tool, cargo)) {
            releaseParcel(cargo, space);
        }
    }
    return parcel;
}
