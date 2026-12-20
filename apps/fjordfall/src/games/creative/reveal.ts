import { AREA, type Sketch } from '../../drawing/extrusion.ts';
import { restPose } from '../../parts/animation/animation.ts';
import { createPart, type ObjectPart } from '../../parts/part-selection.ts';
import { animate } from '../../play/actions/part-animation.ts';
import type { PlayObject } from '../../play/play-object.ts';

// Keep the original start time even when another switch toggles the cover off.
export function holdReveal(body: PlayObject, partId: string, start: number) {
    if (body.animations.get(partId) !== start && body.item.parts?.some((part) => part.id === partId && part.clip)) {
        animate(body, partId, { play: true, tick: start });
    }
}

// Pull a cover into the solid starter so the next layer stays visible after the clip ends.
export function reveal(
    sketch: Sketch,
    identity: Pick<ObjectPart, 'id' | 'name'>,
    cover: (ink: number, pixel: number) => number | undefined
): { sketch: Sketch; part: ObjectPart; } {
    const blocks: number[] = [];
    const overrides = { ...sketch.overrides };
    const front = (sketch.depth - 1) * AREA;
    sketch.grid.forEach((ink, pixel) => {
        const colour = ink ? cover(ink, pixel) : undefined;
        if (colour !== undefined) {
            blocks.push(front + pixel);
            overrides[front + pixel] = colour;
        }
    });
    const part: ObjectPart = {
        ...createPart({ ...identity, blocks, light: '#ffbf52' }),
        axis: 'z',
        travel: 2,
        clip: {
            name: identity.name,
            duration: .2,
            speed: 1,
            loop: false,
            reverse: false,
            repeat: 1,
            keys: [{ ...restPose, time: 0 }, { ...restPose, time: .2, translation: [0, 0, -2] }]
        }
    };
    return { sketch: { ...sketch, overrides }, part };
}
