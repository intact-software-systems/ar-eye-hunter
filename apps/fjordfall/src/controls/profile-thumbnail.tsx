import { useLayoutEffect, useRef } from 'react';

import {
    AREA,
    GRID_SIZE,
    resolveFaceInk,
    type Volume
} from '../drawing/extrusion.ts';
import type { OutlineOption } from '../drawing/forms/outline-options.ts';

interface ThumbnailProps {
    readonly option: OutlineOption;
}

interface Projection {
    readonly blocks: Int32Array;
    readonly width: number;
    readonly height: number;
    readonly face: number;
}

interface ProfileViews {
    readonly front: Projection;
    readonly section: Projection;
}

export function ProfileThumbnail({ option }: ThumbnailProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    useLayoutEffect(() => {
        const pen = canvas.current?.getContext('2d');
        if (pen) {
            drawThumbnail(pen, option);
        }
    }, [option]);
    const views = option.cutawayRow === undefined ? ' front and side' : ' front and cutaway';
    return <canvas ref={canvas} role="img" aria-label={option.profile + views} width={160} height={84} />;
}

function computeViews({ volume, cutawayRow }: OutlineOption): ProfileViews {
    const { cells, minX, maxX, minRow, maxRow, minZ, maxZ } = volume;
    const width = maxX - minX + 1;
    const height = maxRow - minRow + 1;
    const depth = maxZ - minZ + 1;
    const rows = cutawayRow === undefined ? height : width;
    const front = new Int32Array(width * height).fill(-1);
    const section = new Int32Array(depth * rows).fill(-1);
    // Ascending block indices retain the nearest occupied cell on the +Z and +X faces.
    for (let block = 0; block < cells.length; block++) {
        if (!cells[block]) {
            continue;
        }
        const x = block % GRID_SIZE - minX;
        const row = Math.floor(block % AREA / GRID_SIZE);
        const z = Math.floor(block / AREA);
        front[(row - minRow) * width + x] = block;
        if (cutawayRow === undefined) {
            section[(row - minRow) * depth + maxZ - z] = block;
        }
        else if (row === cutawayRow) {
            section[x * depth + maxZ - z] = block;
        }
    }
    return {
        front: { blocks: front, width, height, face: 5 },
        section: { blocks: section, width: depth, height: rows, face: cutawayRow === undefined ? 1 : 2 }
    };
}

function drawThumbnail(pen: CanvasRenderingContext2D, option: OutlineOption) {
    const { volume, cutawayRow } = option;
    const { width, height } = pen.canvas;
    pen.clearRect(0, 0, width, height);
    if (!volume.count) {
        return;
    }
    const { front, section } = computeViews(option);
    const gap = 12;
    const scale = Math.min(
        (width - gap) / (front.width + section.width),
        height / Math.max(front.height, section.height)
    );
    const available = width - gap - scale * front.width;
    // Magnify the slice across depth so a one-block shell is readable at phone size.
    const sliceScale = cutawayRow === undefined ? scale : Math.max(scale, Math.min(40, available) / section.width);
    const left = (available - section.width * sliceScale) / 2;
    const top = (height - scale * front.height) / 2;
    drawProjection(pen, option, { ...front, left, top, scale, across: scale });
    drawProjection(pen, option, {
        ...section,
        left: left + scale * front.width + gap,
        top: (height - scale * section.height) / 2,
        scale,
        across: sliceScale
    });
    if (cutawayRow !== undefined) {
        const line = top + scale * (cutawayRow - volume.minRow + .5);
        pen.fillStyle = '#0c1825';
        pen.fillRect(left - 2, line - 2, front.width * scale + 4, 4);
        pen.fillStyle = '#ffda73';
        pen.fillRect(left - 2, line - 1, front.width * scale + 4, 2);
    }
}

interface PositionedProjection extends Projection {
    readonly left: number;
    readonly top: number;
    readonly scale: number;
    readonly across: number;
}

function drawProjection(pen: CanvasRenderingContext2D, option: OutlineOption, view: PositionedProjection) {
    const { left, top, width, blocks, scale, across, face } = view;
    const { volume, base } = option;
    for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        if (block < 0) {
            continue;
        }
        const x = left + i % width * across;
        const y = top + Math.floor(i / width) * scale;
        const ink = resolveFaceInk(volume, block, face);
        pen.fillStyle = base.palette[ink - 1].colour;
        pen.globalAlpha = face === 5 ? frontLight(volume, block) : 1;
        pen.fillRect(
            Math.round(x),
            Math.round(y),
            Math.round(x + across) - Math.round(x),
            Math.round(y + scale) - Math.round(y)
        );
    }
    pen.globalAlpha = 1;
}

function frontLight(volume: Volume, block: number) {
    const inset = volume.maxZ - Math.floor(block / AREA);
    return 1 - .6 * inset / Math.max(1, volume.maxZ - volume.minZ);
}
