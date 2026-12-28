import {
    directions,
    grainAxes,
    textures
} from '../../materials/patterns/texture-brush.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { BlockProjection } from './block-projections.ts';

const motifs = {
    Fur: 'M-3 -3L-2 2M0 -2L0 4M3 -3L2 2',
    Feathers: 'M0 -4V4M-3 -2L0 0L3 -2M-3 1L0 3L3 1',
    Scales: 'M-4 -2Q0 8 4 -2',
    Polished: 'M-2 -3L2 3M1 -3L3 0',
    Metal: 'M-4 -2H4M-3 1H3M-2 3H2'
};

interface Tile {
    readonly left: number;
    readonly top: number;
    readonly step: number;
}

export function texturePreview(item: WorldObject, view: BlockProjection) {
    const finishes = item.sketch.faceFinishes;
    if (!finishes) {
        return;
    }
    const axes = grainAxes(view.face, item.forward);
    const paths = new Map(textures.map((style) => [style, new Path2D(motifs[style])]));
    return (pen: CanvasRenderingContext2D, block: number, { left, top, step }: Tile) => {
        const paint = finishes[block * 6 + view.face]?.properties;
        if (!paint?.style) {
            return;
        }
        const style = textures.find((texture) => texture === paint.style);
        if (!style) {
            return;
        }
        const path = paths.get(style)!;
        const quarter = directions.findIndex((direction) => axes[direction] === (paint.grain ?? 'Down'));
        pen.save();
        pen.translate(left + step / 2, top + step / 2);
        pen.rotate(-quarter * Math.PI / 2);
        pen.scale(step / 10, step / 10);
        pen.strokeStyle = '#04102599';
        pen.lineWidth = 2;
        pen.stroke(path);
        pen.strokeStyle = '#ffffffde';
        pen.lineWidth = 1;
        pen.stroke(path);
        pen.restore();
    };
}
