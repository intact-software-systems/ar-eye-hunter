import { createTrout } from '../drawing/create-trout.ts';
import { GRID_SIZE, type Sketch } from '../drawing/extrusion.ts';
import { starter, starterPatterns } from '../drawing/guide/starters.ts';
import {
    composeDrawing,
    drawingLayer,
    layerLimit,
    type Drawing
} from './drawing-layers.ts';

export const starterNames = ['Trout', 'Boat', 'Plane', 'Door', 'Car', 'House', 'Tree'] as const;

const patterns = {
    Trout: createTrout(),
    Boat: starter(starterPatterns.Boat),
    Plane: starter(starterPatterns.Plane),
    Door: starter(starterPatterns.Door),
    Car: starter(starterPatterns.Car),
    House: starter(starterPatterns.House),
    Tree: starter([
        '        B',
        '       BBB',
        '      BWBBB',
        '     BWWBBBB',
        '       BBB',
        '     BBBBBBB',
        '    BBWBBBBBB',
        '   BWWBBBBBBBB',
        '     BBBBBBB',
        '    BBBBBBBBB',
        '  BBWWBBBBBBBBB',
        ' BBBBBBBBBBBBBBB',
        '       NYN',
        '       NYN',
        '      NNYNN'
    ])
};
const colours = [9, 8, 6, 5, 7, 11, 10, 3, 4, 2];

export function originalStarter(grid: readonly number[]) {
    return starterNames.find((name) => patterns[name].grid.every((ink, pixel) => ink === grid[pixel]));
}

export function starterVariation(name: typeof starterNames[number], index: number): Sketch {
    const source = patterns[name];
    if (!index) {
        return source;
    }
    const width = [1, .8, 1, .9, .75, .95][index % 6];
    const height = [.85, 1, 1.1, .95, 1.1, .8][index % 6];
    const grid = source.grid.map((_, i) => {
        const column = Math.round(31.5 + (i % GRID_SIZE - 31.5) / width);
        const x = index % 3 === 0 ? GRID_SIZE - 1 - column : column;
        const y = Math.round(31.5 + (Math.floor(i / GRID_SIZE) - 31.5) / height);
        if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) {
            return 0;
        }
        const ink = source.grid[y * GRID_SIZE + x];
        if (!ink || ink === 1 || ink >= 14) {
            return ink;
        }
        return colours[(Math.floor(index / 6) + ink) % colours.length];
    });
    return { ...source, grid };
}

interface StarterPattern extends Sketch {
    readonly layerName?: string;
}

export function addStarter(drawing: Drawing, { layerName, ...pattern }: StarterPattern, id: string): Drawing | string {
    if (!drawing.layers) {
        if (Object.keys(drawing.overrides).length) {
            return 'Keep your block edits. Start another drawing to use a starter.';
        }
        if (!drawing.grid.some(Boolean)) {
            return pattern;
        }
    }
    const layers = drawing.layers ?? [{ ...drawingLayer('base', 1), grid: drawing.grid, depth: drawing.depth }];
    if (layers.length >= layerLimit) {
        return 'All eight layers are in use.';
    }
    if (layers.some((layer) => layer.id === id)) {
        return 'Could not add a layer. Try again.';
    }
    const blank = drawingLayer(id, layers.length + 1);
    const layer = { ...blank, grid: pattern.grid, depth: pattern.depth, name: layerName ?? blank.name };
    return composeDrawing([...layers, layer]);
}
