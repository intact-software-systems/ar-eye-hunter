import { useRef } from 'react';

import { AREA, MAX_DEPTH } from '../drawing/extrusion.ts';
import type { Studio } from '../world/studio.ts';
import {
    composeDrawing,
    directions,
    drawingLayer,
    layerLimit,
    type DrawingLayer
} from './drawing-layers.ts';
import {
    layerSpan,
    layerStart,
    offsetLimit
} from './layer-depth.ts';
import './layers.css';

interface LayerProps {
    readonly studio: Studio;
    readonly active: string;
    readonly select: (id: string) => void;
}
export function LayerPanel({ studio, active, select }: LayerProps) {
    const panel = useRef<HTMLDialogElement>(null);
    const drawing = studio.snapshot().world.sketch;
    const layers = drawing.layers ?? [{ ...drawingLayer('base', 1), grid: drawing.grid, depth: drawing.depth }];
    const index = Math.max(0, layers.findIndex((l) => l.id === active));
    const layer = layers[index];
    const count = layer.grid.filter(Boolean).length;
    const limit = offsetLimit(layer.depth, layer.direction);
    const min = layer.direction === 'Centre' ? -limit : 0;
    function save(next: readonly DrawingLayer[], id = layer.id) {
        if (studio.paint(composeDrawing(next))) {
            select(id);
        }
    }
    function change(edit: Partial<DrawingLayer>) {
        const updated = { ...layer, ...edit };
        const max = offsetLimit(updated.depth, updated.direction);
        const offset = Math.max(updated.direction === 'Centre' ? -max : 0, Math.min(max, updated.offset));
        save(layers.map((l) => l === layer ? { ...updated, offset } : l));
    }
    function add(copy: boolean) {
        let number = 1;
        while (layers.some((l) => l.name === 'Layer ' + number)) {
            number++;
        }
        const blank = drawingLayer(studio.nextId(), number);
        const next = copy ? { ...layer, id: blank.id, name: blank.name, locked: false, visible: true } : blank;
        save([...layers, next], next.id);
    }
    function move(delta: number) {
        const items = [...layers];
        items.splice(index, 1);
        items.splice(index + delta, 0, layer);
        save(items);
    }
    return (
        <>
            <button aria-label="Layers" onClick={() => panel.current?.showModal()}>
                Layers{drawing.layers ? ' · ' + (index + 1) : ''}
            </button>
            <dialog className="layer-panel" ref={panel} aria-label="Drawing layers">
                <div className="row">
                    <strong>Layers · {layers.length}/{layerLimit}</strong>
                    <button className="primary" onClick={() => panel.current?.close()}>Done</button>
                </div>
                {!drawing.layers && Object.keys(drawing.overrides).length
                    ? <p>This imported drawing already contains block edits. Keep those edits by using Make 3D.</p>
                    : (
                        <>
                            <div className="layer-list">
                                {[...layers].reverse().map((l) => (
                                    <button
                                        key={l.id}
                                        aria-pressed={l === layer}
                                        onClick={() => select(l.id)}
                                    >
                                        {l.name}
                                        <small>
                                            {l.visible ? l.depth + ' deep' : 'Hidden'}
                                            {l.locked ? ' · Locked' : ''}
                                        </small>
                                    </button>
                                ))}
                            </div>
                            <div className="layer-pair">
                                <button disabled={layers.length >= layerLimit} onClick={() => add(false)}>
                                    Add layer
                                </button>
                                <button disabled={layers.length >= layerLimit} onClick={() => add(true)}>
                                    Duplicate layer
                                </button>
                            </div>
                            <small>{count} painted pixel{count === 1 ? '' : 's'}</small>
                            <div className="layer-pair">
                                <button onClick={() => change({ locked: !layer.locked })}>
                                    {layer.locked ? 'Unlock layer' : 'Lock layer'}
                                </button>
                                <button onClick={() => change({ visible: !layer.visible })}>
                                    {layer.visible ? 'Hide layer' : 'Show layer'}
                                </button>
                            </div>
                            <label>
                                Layer depth<select
                                    disabled={layer.locked}
                                    value={layer.depth}
                                    onChange={(e) => change({ depth: Number(e.target.value) })}
                                >
                                    {Array.from(
                                        { length: MAX_DEPTH },
                                        (_, i) => <option key={i} value={i + 1}>{i + 1}</option>
                                    )}
                                </select>
                            </label>
                            <label>
                                Extrude from<select
                                    disabled={layer.locked}
                                    value={layer.direction}
                                    onChange={(e) => change({ direction: e.target.value as DrawingLayer['direction'] })}
                                >
                                    {directions.map((d) => <option key={d}>{d}</option>)}
                                </select>
                            </label>
                            <label>
                                Layer offset<select
                                    disabled={layer.locked}
                                    value={layer.offset}
                                    onChange={(e) => change({ offset: Number(e.target.value) })}
                                >
                                    {Array.from(
                                        { length: limit - min + 1 },
                                        (_, i) => <option key={i} value={min + i}>{min + i}</option>
                                    )}
                                </select>
                            </label>
                            <LayerSide layer={layer} depth={drawing.depth} />
                            <small>
                                {layer.direction === 'Centre'
                                    ? 'Positive offsets shift toward the front.'
                                    : 'Offset moves the layer inward from the chosen face.'}{' '}
                                Higher layers win where blocks overlap.
                            </small>
                            <div className="layer-pair">
                                <button disabled={layer.locked || index === layers.length - 1} onClick={() => move(1)}>
                                    Move up
                                </button>
                                <button disabled={layer.locked || !index} onClick={() => move(-1)}>Move down</button>
                            </div>
                            <div className="layer-pair">
                                <button
                                    disabled={layer.locked || !layer.visible || !count}
                                    onClick={() => change({ grid: Array(AREA).fill(0) })}
                                >
                                    Clear layer
                                </button>
                                <button
                                    disabled={layer.locked || layers.length === 1}
                                    onClick={() => {
                                        const next = layers.filter((l) => l !== layer);
                                        save(next, next.at(-1)!.id);
                                    }}
                                >
                                    Delete layer
                                </button>
                            </div>
                        </>
                    )}
            </dialog>
        </>
    );
}

function LayerSide({ layer, depth }: { readonly layer: DrawingLayer; readonly depth: number; }) {
    const blocks = Math.max(depth, layerSpan(layer));
    const start = layerStart(layer, blocks);
    const end = start + layer.depth;
    return (
        <div
            role="img"
            aria-label={'Side view · blocks ' + (start + 1) + ' to ' + end + ' of ' + blocks}
            className="layer-side"
        >
            Back
            {Array.from({ length: blocks }, (_, i) => <i key={i} data-active={i >= start && i < end} />)}
            Front
        </div>
    );
}
