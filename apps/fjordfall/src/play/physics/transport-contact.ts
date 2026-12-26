import {
    BLOCK_SIZE,
    blockCenter,
    type Volume
} from '../../drawing/extrusion.ts';
import type { AnimationClip } from '../../parts/animation/animation.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { overlaps, type Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { overlapsHeight, touchesSolid } from './collision.ts';

export interface Tool {
    readonly id: string;
    readonly clip: AnimationClip;
    readonly unit: number;
    readonly whole: boolean;
    readonly pad: { x: number; y: number; z: number; width: number; height: number; depth: number; };
}

export function transportTools(item: WorldObject, volume: Volume) {
    const tools: Tool[] = [];
    const unit = BLOCK_SIZE * (item.scale ?? 1);
    for (const part of item.parts ?? []) {
        if (part.hidden || !part.clip?.transport) {
            continue;
        }
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        function include(index: number) {
            blockCenter(volume, index).forEach((value, i) => {
                min[i] = Math.min(min[i], value);
                max[i] = Math.max(max[i], value);
            });
        }
        if (part.whole) {
            volume.cells.forEach((cell, i) => {
                if (cell) {
                    include(i);
                }
            });
        }
        else {
            for (const index of part.blocks) {
                include(index);
            }
        }
        const center = min.map((value, i) => (value + max[i]) * unit / 2);
        const size = min.map((value, i) => (max[i] - value + 1) * unit);
        tools.push({
            id: part.id,
            whole: !!part.whole,
            unit,
            clip: part.clip,
            pad: {
                x: center[0],
                y: center[1],
                z: center[2],
                width: size[0],
                height: size[1],
                depth: size[2]
            }
        });
    }
    return tools;
}
export function rotateOffset(yaw: number, x: number, z: number) {
    return { x: x * Math.cos(yaw) + z * Math.sin(yaw), z: z * Math.cos(yaw) - x * Math.sin(yaw) };
}
export function toolFootprint(machine: PlayObject, tool: Tool): Tool['pad'] & Footprint {
    const { pad } = tool;
    const { x, z, yaw } = machine.box;
    const offset = rotateOffset(yaw, pad.x, pad.z);
    return { ...pad, yaw, x: x + offset.x, z: z + offset.z };
}
export function inContact(machine: PlayObject, tool: Tool, cargo: PlayObject) {
    const { pad } = tool;
    const face = toolFootprint(machine, tool);
    const bottom = machine.elevation + (machine.travelSize?.clearance ?? 0) + pad.y - pad.height / 2;
    if (
        tool.clip.transport?.kind === 'Gripper' && tool.whole && Math.abs(cargo.deck - bottom) < 1e-6 &&
        overlaps(face, cargo.box)
    ) {
        return true;
    }
    if (Math.abs(cargo.bottom - bottom - pad.height) < 1e-6 && overlaps(face, cargo.box)) {
        return true;
    }
    return tool.clip.transport?.kind === 'Gripper' && overlapsHeight(cargo, bottom, pad.height) &&
        touchesSolid(face, cargo.box, true);
}
