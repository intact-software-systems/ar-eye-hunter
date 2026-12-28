import { sampleAnimation } from '../../parts/animation/animation.ts';
import type { Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import type { PlaySpace } from './play-space.ts';
import { availableCargo } from './sweep.ts';
import {
    inContact,
    rotateOffset,
    type Tool
} from './transport-contact.ts';
import { moveParcel, releaseParcel } from './transport-motion.ts';

export interface Grip {
    readonly tool: Tool;
    readonly start: number;
    readonly anchor: Footprint;
    readonly elevation: number;
    readonly origin: Footprint;
    readonly bottom: number;
}

export function running(machine: PlayObject, tool: Tool, space: PlaySpace) {
    if (
        machine.broken || machine.open || machine.carrier || machine.heldBy || machine.load ||
        space.occupied.has(machine) ||
        !machine.item.solid || machine.item.swim || machine.item.behavior?.kind === 'Carry' ||
        machine.item.abilities?.enabled.includes('Spin')
    ) {
        return;
    }
    if (!tool.whole && machine.item.parts?.some((part) => part.whole && machine.animations.has(part.id))) {
        return;
    }
    return machine.animations.get(tool.id);
}

export function carry(cargo: PlayObject, space: PlaySpace, tick: number) {
    const grip = cargo.grip;
    const machine = cargo.carrier;
    if (!grip || !machine) {
        return;
    }
    const { tool, anchor, start, origin, bottom } = grip;
    // A suspended whole hook lifts the parcel through its own empty rest position.
    if (
        tool.whole && bottom + cargo.bounds.height <= grip.elevation + 1e-8 && anchor === machine.box &&
        !space.occupied.has(machine)
    ) {
        space = { ...space, objects: space.objects.filter((body) => body !== machine) };
    }
    if (
        cargo.broken || running(machine, tool, space) !== start || anchor !== machine.box ||
        grip.elevation !== machine.elevation
    ) {
        releaseParcel(cargo, space);
        return;
    }
    const elapsed = (tick - start) % 240;
    const [x, y, z] = sampleAnimation(tool.clip, elapsed / 60).translation;
    const delta = rotateOffset(anchor.yaw, x * tool.unit, z * tool.unit);
    const destination = { x: origin.x + delta.x, z: origin.z + delta.z, bottom: bottom + y * tool.unit };
    if (!moveParcel(cargo, destination, space) || elapsed >= 180) {
        releaseParcel(cargo, space);
    }
}

export function acquireGrips(space: PlaySpace, tick: number) {
    let message;

    for (const machine of space.objects) {
        for (const tool of machine.tools) {
            const start = running(machine, tool, space);
            if (start === undefined || tool.clip.transport?.kind !== 'Gripper') {
                continue;
            }
            if (!(tick === start || start === 0 && tick === 1 || (tick - start) % 240 === 0)) {
                continue;
            }
            const cargo = space.objects.find((body) =>
                body !== machine && body.item.cargo === 'Lift' && availableCargo(body, space) &&
                inContact(machine, tool, body)
            );
            if (!cargo) {
                const tracked = space.machineTrial?.trackedParcel;
                if (tracked && availableCargo(tracked, space)) {
                    space.machineTrial?.missedGrip(machine, inContact(machine, tool, tracked));
                }
                continue;
            }
            space.machineTrial?.grip(machine, cargo);
            cargo.carrier = machine;
            cargo.grip = {
                tool,
                start,
                anchor: machine.box,
                elevation: machine.elevation,
                origin: cargo.box,
                bottom: cargo.bottom
            };
            message = 'Gripped ' + cargo.item.name;
        }
    }
    return message;
}
