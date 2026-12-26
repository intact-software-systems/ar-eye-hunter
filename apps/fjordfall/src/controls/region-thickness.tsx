import { useMemo, useState } from 'react';

import {
    computeVolume,
    GRID_SIZE,
    type Sketch,
    type Volume
} from '../drawing/extrusion.ts';
import { strokeEffects } from '../drawing/forms/round-sections.ts';
import {
    computeThicknessSelection,
    type ThicknessAction,
    type ThicknessSelectionEdit
} from '../drawing/thickness-selection.ts';
import type { BlockGrid } from '../layers/projection/block-projections.ts';
import { ProjectionCanvas } from '../layers/projection/projection-canvas.tsx';
import type { Studio } from '../world/studio.ts';
import type { OutlinePreview } from '../world/studio/outline-preview.ts';

interface RegionThicknessProps {
    readonly effects: boolean;
    readonly studio: Studio;
    readonly preview: OutlinePreview;
    readonly back: () => void;
}

export function RegionThickness({ studio, preview, back, effects }: RegionThicknessProps) {
    const [mode, choose] = useState<ThicknessSelectionEdit['mode']>('Pick');
    const [selection, select] = useState<readonly number[]>([]);
    const { model, choice, previous } = preview;
    const pixels = useMemo(() => selection.filter((pixel) => model.sketch.grid[pixel]), [selection, model.sketch]);
    // Restoring a fill must not restore a selection that disappeared with it.
    if (pixels.length !== selection.length) {
        select(pixels);
    }

    const allInk = effects && coversDrawing(preview, pixels);

    function undo() {
        if (previous.at(-1)?.profile !== 'Soft') {
            back();
        }
        studio.outline('undo');
    }

    return (
        <aside
            className="inspector workshop-panel outline-tools"
            aria-label="Region thickness"
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    back();
                }
            }}
        >
            <div className="row">
                <button autoFocus onClick={back}>Back</button>
                <button disabled={!previous.length} onClick={undo}>Undo choice</button>
            </div>
            <div className="workshop-tools">
                <div className="row">
                    {(['Pick', 'Add', 'Remove'] as const).map((tool) => (
                        <button
                            key={tool}
                            aria-pressed={tool === mode}
                            onClick={() => choose(tool)}
                        >
                            {tool}
                        </button>
                    ))}
                </div>
                <small>
                    {mode === 'Pick'
                        ? 'Tap a colour patch or use arrows + Enter.'
                        : 'Tap or drag a box. Arrows + Enter for one cell.'}
                </small>
                <ThicknessSelection preview={preview} mode={mode} pixels={pixels} select={select} />
                <ThicknessButtons allInk={allInk} effects={effects} studio={studio} choice={choice} pixels={pixels} />
            </div>
        </aside>
    );
}

interface ThicknessSelectionProps {
    readonly preview: OutlinePreview;
    readonly mode: ThicknessSelectionEdit['mode'];
    readonly pixels: readonly number[];
    readonly select: (pixels: readonly number[]) => void;
}

function ThicknessSelection({ preview, mode, pixels, select }: ThicknessSelectionProps) {
    const { sketch } = preview.model;
    // Keep paper-only pixels selectable even after removing the entire outer edge.
    const bounds = preview.options[0].base;
    const paper = useMemo(() => computeVolume(bounds), [bounds]);
    const shape = useMemo(() => computeSelectionGrid(sketch, pixels, paper), [sketch, pixels, paper]);
    function apply(points: number[]) {
        const start = shape.locations[points[0]];
        const end = shape.locations[points[points.length - 1]];
        // Separate a proposed fill from adjoining marks even when they share a colour.
        const grid = sketch.grid.slice();
        for (const region of preview.regions) {
            for (const pixel of region.pixels) {
                grid[pixel] = -grid[pixel];
            }
        }
        select(computeThicknessSelection(grid, pixels, { mode, start, end }));
    }
    return (
        <div className="thickness-selection">
            <div>
                <ProjectionCanvas side="Region" view={shape.view} palette={shape.palette} apply={apply} />
            </div>
            <div>
                <strong role="status">{pixels.length} selected</strong>
                <button disabled={!pixels.length} onClick={() => select([])}>Clear selection</button>
            </div>
        </div>
    );
}

interface ThicknessButtonsProps {
    readonly allInk: boolean;
    readonly effects: boolean;
    readonly studio: Studio;
    readonly choice: OutlinePreview['choice'];
    readonly pixels: readonly number[];
}

function ThicknessButtons({ studio, choice, pixels, effects, allInk }: ThicknessButtonsProps) {
    function option(thickness: ThicknessAction['thickness']) {
        return (
            <button
                key={thickness}
                disabled={!pixels.length || (allInk && thickness === 'Paper only')}
                aria-pressed={thickness === 'Reset'
                    ? undefined
                    : !!pixels.length && pixels.every((pixel) => choice.thickness?.[pixel]?.kind === thickness)}
                onClick={() => studio.outline({ pixels, thickness })}
            >
                {thickness}
            </button>
        );
    }
    return (
        <>
            <div className="thickness-options" role="group" aria-label="Shape selected region">
                {(['Thin', 'Puff', 'Tube', 'Sharp', 'Reset'] as const).map(option)}
            </div>
            {effects && (
                <>
                    <div className="row" role="group" aria-label="Stroke effects">
                        {strokeEffects.map(option)}
                    </div>
                    <small role="status">
                        {allInk
                            ? 'Keep some ink in 3D. Select a smaller area.'
                            : 'Paper only leaves scenery out of 3D. Reset keeps your ink.'}
                    </small>
                </>
            )}
        </>
    );
}

interface SelectionGrid {
    readonly locations: readonly number[];
    readonly view: BlockGrid;
    readonly palette: Sketch['palette'];
}

function computeSelectionGrid(sketch: Sketch, pixels: readonly number[], bounds: Volume): SelectionGrid {
    const { minX, minRow, maxX, maxRow } = bounds;
    const width = maxX - minX + 1;
    const height = maxRow - minRow + 1;
    const selected = new Set(pixels);
    const locations = Array.from(
        { length: width * height },
        (_, i) => (minRow + Math.floor(i / width)) * GRID_SIZE + minX + i % width
    );
    const blocks = locations.map((pixel) => sketch.grid[pixel] ? pixel : -1);
    const inks = locations.map((pixel) => {
        if (!selected.has(pixel)) {
            return sketch.grid[pixel];
        }
        const checker = (pixel % GRID_SIZE + Math.floor(pixel / GRID_SIZE)) % 2;
        return sketch.palette.length + 1 + checker;
    });
    const palette: Sketch['palette'] = [...sketch.palette, { colour: '#091720', material: 'Paint' }, {
        colour: '#60edc3',
        material: 'Paint'
    }];
    return { locations, view: { width, height, blocks, inks }, palette };
}

function coversDrawing({ model, choice }: OutlinePreview, pixels: readonly number[]) {
    const selected = new Set(pixels);
    return !!pixels.length &&
        !model.sketch.grid.some((ink, pixel) =>
            ink && !selected.has(pixel) && choice.thickness?.[pixel]?.kind !== 'Paper only'
        );
}
