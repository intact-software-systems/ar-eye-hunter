import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { createClip } from '../../parts/animation/animation.ts';
import { createPart, validateParts } from '../../parts/part-selection.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { movingPixels } from './moving-pixels.ts';
import {
    withGait,
    withoutGait,
    withTravelPart,
    type Gait,
    type TravelControl
} from './travel-design.ts';
import { paintedSurface } from './wheel-pixels.ts';

export interface PaintedMotion {
    readonly item: WorldObject;
    readonly name: TravelControl | Gait;
    readonly ids: readonly string[];
    readonly forward: number;
    readonly joints: readonly number[];
}

export function paintMotion({ item, name, ids, forward, joints }: PaintedMotion): WorldObject | string {
    const issue = jointIssue(item, joints);
    if (issue) {
        return issue;
    }
    const { cells, grid } = paintedSurface(item);
    const parts = [...item.parts ?? []];
    const positions = joints.toSorted((a, b) => a % GRID_SIZE - b % GRID_SIZE);
    const { label, axis, motion } = motionKit(name);
    const moving = new Set<number>();
    for (const [index, joint] of positions.entries()) {
        const left = index === 0;
        const pixels = movingPixels({ grid, name, joint, left });
        if (!pixels.size) {
            return 'Pick a painted spot.';
        }
        const blocks: number[] = [];
        const pivots: number[] = [];
        for (const pixel of pixels) {
            if (moving.has(pixel)) {
                return 'The parts overlap. Try separate colours or move the joints farther out.';
            }
            moving.add(pixel);
            for (let block = pixel; block < cells.length; block += AREA) {
                if (cells[block]) {
                    blocks.push(block);
                    if (pixel === joint) {
                        pivots.push(block);
                    }
                }
            }
        }

        const part = createPart({
            id: ids[index],
            name: (left ? 'Left ' : 'Right ') + label,
            blocks: blocks.sort((a, b) => a - b),
            light: item.light
        });

        const clip = createClip(motion, axis, part.travel);
        parts.push({
            ...part,
            pivot: pivots[Math.floor(pivots.length / 2)],
            axis,
            ability: 'Automatic',
            clip: {
                ...clip,
                reverse: name === 'Drive' ? forward === 3 : left,
                speed: name === 'Crawl' ? .5 : 1
            }
        });
    }
    if (grid.every((ink, pixel) => !ink || moving.has(pixel))) {
        return 'Leave some of the body still.';
    }
    const bare = baseForMotion(item, name);
    const next = { ...bare, forward, parts };
    return validateParts(next)[0] ?? next;
}

function baseForMotion(item: WorldObject, name: PaintedMotion['name']) {
    return name === 'Fly'
        ? withTravelPart(item, 'wings', undefined)
        : name === 'Drive'
        ? withoutGait(withTravelPart(item, 'wheels', undefined))
        : withGait(item, { kind: name, painted: true });
}

function jointIssue(item: WorldObject, joints: readonly number[]) {
    if (joints.length !== 2 || joints[0] % GRID_SIZE === joints[1] % GRID_SIZE) {
        return 'Mark two different sides of your drawing.';
    }
    if ((item.parts?.length ?? 0) > 30) {
        return 'Free two parts before adding motion.';
    }
}

function motionKit(name: PaintedMotion['name']) {
    const label = name === 'Drive' ? 'wheel' : name === 'Fly' ? 'wing' : 'leg';
    const axis = name === 'Fly' ? 'y' : 'z';
    const motion = name === 'Drive' ? 'Spin' : name === 'Fly' ? 'Flap' : 'Swing';
    return { label, axis, motion } as const;
}
