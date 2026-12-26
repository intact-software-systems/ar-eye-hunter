import { partColours } from '../../abilities/part-colours.tsx';
import { projectBlocks, resolveDrawingSide } from '../../layers/projection/block-projections.ts';
import type { FaceDesign, WorldObject } from '../../world/fjord-world.ts';
import { isExposedFace } from '../block-mount.ts';
import { colours } from '../palette.ts';

export function newFace(face: number): FaceDesign {
    return { version: 1, face, personality: 'Curious', style: 'Eye', tint: partColours.Aqua, flip: false };
}

export function suggestFace(source: WorldObject): FaceDesign | undefined {
    if (source.faceDesign) {
        return source.faceDesign;
    }
    const projections = projectBlocks(source);
    const drawing = projections[resolveDrawingSide(source.forward)];
    // Reserve half the larger single eye's span even when the visitor starts with a pair.
    const radius = Math.max(drawing.width, drawing.height) * .1;
    const clearance = Math.max(1, radius);
    const view = drawing.height - .5 < radius ? projections.Top : drawing;
    // A hidden upper part may leave only low supports. Keep the highest exposed row eligible.
    const exposed = view.blocks.map((block) => isExposedFace(block * 6 + view.face, view.volume.cells));
    const highestRow = Math.floor(exposed.indexOf(true) / view.width);
    const lowestCenter = view === drawing ? Math.max(highestRow + .5, view.height - clearance) : view.height;
    // Reserve a square behind the pair and its brows, even if the player starts with a single eye.
    const margin = Math.round(Math.max(view.width, view.height) * .16);
    function fits(point: number) {
        const column = point % view.width;
        if (column < margin || column + margin >= view.width) {
            return false;
        }
        for (let row = -margin; row <= margin; row++) {
            for (let offset = -margin; offset <= margin; offset++) {
                if (!exposed[point + row * view.width + offset]) {
                    return false;
                }
            }
        }
        return true;
    }
    const candidates = [];
    for (const [point, block] of view.blocks.entries()) {
        const rowCenter = Math.floor(point / view.width) + .5;
        if (rowCenter > lowestCenter || !exposed[point]) {
            continue;
        }
        const x = point % view.width + .5 - view.width / 2;
        const y = rowCenter - view.height * .4;
        candidates.push({ point, face: block * 6 + view.face, distance: x * x + y * y });
    }
    // A single light glint surrounded by a dark pupil is a stronger cue than the centre of a flank.
    if (view === drawing) {
        const ink = (pixel: number) => source.sketch.palette[view.inks[pixel] - 1]?.colour;
        const eyes = candidates.filter(({ point }) => {
            const x = point % view.width;
            if (x === 0 || x === view.width - 1 || (ink(point) !== colours[0] && ink(point) !== colours[15])) {
                return false;
            }
            return [point - 1, point + 1, point - view.width, point + view.width].every((pixel) =>
                ink(pixel) === colours[14] || ink(pixel) === colours[13]
            );
        });
        if (eyes.length === 1) {
            return newFace(eyes[0].face);
        }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    const mount = candidates.find(({ point }) => fits(point)) ?? candidates[0];
    return mount && newFace(mount.face);
}
