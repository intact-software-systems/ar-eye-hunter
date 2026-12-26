import {
    useEffect,
    useRef,
    useState,
    type PointerEvent
} from 'react';

import { computeStroke } from '../../drawing/board/stroke.ts';
import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { MaterialSlider } from '../../materials/picker/material-slider.tsx';
import type { Generation, Terrain } from '../landscapes.ts';
import { cursorAfterKey } from './cursor-after-key.ts';
import {
    colours,
    drawMap,
    startingRow
} from './draw-map.ts';
import type { WorldMap } from './world-map.ts';
import './map-painter.css';

interface MapRevision {
    readonly map: WorldMap;
    readonly point: number | undefined;
}
interface MapProps {
    readonly active: boolean;
    readonly terrain: Terrain;
    readonly generation: Generation;
    readonly cancel: () => void;
    readonly apply: (map: WorldMap, point: number | undefined) => void;
}
const layers = {
    relief: ['Restore', 'Water', 'Land', 'Hills', 'Mountain'],
    biomes: ['Restore', 'Meadow', 'Dunes', 'Tundra', 'Cliffs']
};
const tools = ['Brush', 'Line', 'Fill'] as const;
const center = AREA / 2 + GRID_SIZE / 2;
function emptyMap(): WorldMap {
    return { relief: Array<number>(AREA).fill(0), biomes: Array<number>(AREA).fill(0), blend: 75 };
}
function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const cell = (fraction: number) => Math.min(GRID_SIZE - 1, Math.max(0, Math.floor(fraction * GRID_SIZE)));
    return cell((event.clientY - rect.top) / rect.height) * GRID_SIZE + cell((event.clientX - rect.left) / rect.width);
}
function useMapPainting({ active, terrain, generation, apply, cancel }: MapProps) {
    const [layer, setLayer] = useState<keyof typeof layers>('relief');
    const { history, index, select, current, commit } = useMapHistory(generation, layer);
    const [ink, paint] = useState(2);
    const [tool, setTool] = useState<typeof tools[number]>('Brush');
    const [size, resize] = useState(5);
    const [cursor, aim] = useState(center);
    const [pending, preview] = useState<WorldMap>();
    const gesture = useRef<{ id: number; start: number; last: number; map: WorldMap; } | null>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const map = pending ?? current;
    useEffect(() => {
        if (!active) {
            discard();
            return;
        }
        const ctx = canvas.current?.getContext('2d');
        if (ctx) {
            drawMap(ctx, { ...terrain, edits: {}, generation: { ...generation, map } });
        }
    }, [active, terrain, generation, map]);
    function stroke(base: WorldMap, from: number, to: number): WorldMap {
        return { ...base, [layer]: computeStroke(base[layer], { points: [from, to], ink, tool, size, round: true }) };
    }
    function move(event: PointerEvent<HTMLCanvasElement>) {
        const drag = gesture.current;
        const cell = point(event);
        aim(cell);
        if (!drag || drag.id !== event.pointerId) {
            return;
        }
        if (cell !== drag.last && tool !== 'Fill') {
            drag.map = tool === 'Line' ? stroke(current, drag.start, cell) : stroke(drag.map, drag.last, cell);
            drag.last = cell;
            preview(drag.map);
        }
        return drag.map;
    }
    function startStroke(event: PointerEvent<HTMLCanvasElement>) {
        if (gesture.current || event.button !== 0) {
            return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        const start = point(event);
        aim(start);
        const map = stroke(current, start, start);
        gesture.current = { id: event.pointerId, start, last: start, map };
        preview(map);
    }
    function discard() {
        gesture.current = null;
        preview(undefined);
    }
    return {
        editor: { active, terrain, cancel, apply, current, history, index, select, map, commit },
        brush: { tool, size, cursor, layer, setLayer, paint, ink, setTool, resize },
        drawing: { canvas, gesture, aim, stroke, startStroke, move, discard }
    };
}

export function MapPainter(props: MapProps) {
    const model = useMapPainting(props);
    const { editor: { active, terrain, cancel, apply, current, history, index }, brush: { tool, size, cursor } } =
        model;
    if (!active) {
        return null;
    }

    return (
        <>
            <div className="map-painter">
                <div className="map-paper">
                    <strong
                        className="map-start"
                        style={{ top: 'calc(50% + min(100cqw,100cqh) * ' + (startingRow(terrain) - .5) + ')' }}
                    >
                        Start
                    </strong>
                    <MapCanvas {...model} />

                    <BrushFootprint size={tool === 'Fill' ? 1 : size} cursor={cursor} />
                </div>
                <div className="map-tools">
                    <MapLayers {...model} />

                    <MapBrush {...model} />
                </div>
            </div>
            <div className="row map-actions">
                <button onClick={cancel}>Cancel map</button>
                <button className="primary" onClick={() => apply(current, history[index].point)}>Preview in 3D</button>
            </div>
        </>
    );
}
function MapCanvas(
    {
        editor: { current, commit },
        brush: { cursor },
        drawing: { canvas, gesture, aim, stroke, startStroke, move, discard }
    }: ReturnType<typeof useMapPainting>
) {
    return (
        <>
            <canvas
                width={512}
                height={512}
                tabIndex={0}
                aria-label="Paint world map"
                aria-describedby="map-hint"
                ref={canvas}
                onPointerDown={startStroke}
                onPointerMove={move}
                onPointerUp={(event) => {
                    const next = move(event);
                    if (next) {
                        commit(next, gesture.current?.last);
                        discard();
                    }
                }}
                onLostPointerCapture={(event) => {
                    if (event.pointerId === gesture.current?.id) {
                        discard();
                    }
                }}
                onPointerCancel={(event) => {
                    if (event.pointerId === gesture.current?.id) {
                        discard();
                    }
                }}
                onKeyDown={(event) => {
                    if (gesture.current) {
                        return;
                    }
                    const next = cursorAfterKey(cursor, event.key);
                    if (next !== undefined) {
                        aim(next);
                    }
                    else if (event.key === ' ' || event.key === 'Enter') {
                        commit(stroke(current, cursor, cursor), cursor);
                    }
                    else {
                        return;
                    }
                    event.preventDefault();
                }}
            />
        </>
    );
}

function MapLayers({ editor: { terrain }, brush: { layer, setLayer, paint, ink } }: ReturnType<typeof useMapPainting>) {
    const sky = terrain.landscape === 'Sky Islands';
    return (
        <>
            <div className="row">
                <button
                    aria-pressed={layer === 'relief'}
                    onClick={() => {
                        setLayer('relief');
                        paint(2);
                    }}
                >
                    Relief
                </button>
                <button
                    aria-pressed={layer === 'biomes'}
                    onClick={() => {
                        setLayer('biomes');
                        paint(1);
                    }}
                >
                    Biomes
                </button>
            </div>
            <small id="map-hint">Draw or use arrows and Space.</small>
            <div className="map-inks">
                {layers[layer].map((name, i) => (
                    <button
                        key={name}
                        aria-pressed={i === ink}
                        onClick={() => paint(i)}
                    >
                        <span
                            style={{
                                background: (layer === 'relief'
                                    ? [
                                        'transparent',
                                        sky ? colours.Air : colours.Water,
                                        '#a5da81',
                                        '#499452',
                                        '#879aa9'
                                    ]
                                    : ['transparent', colours.Grass, colours.Sand, colours.Snow, colours.Rock])[
                                        i
                                    ]
                            }}
                        />
                        {sky && name === 'Water' ? 'Gap' : name}
                    </button>
                ))}
            </div>
        </>
    );
}

function MapBrush(
    { editor: { current, history, index, select, map, commit }, brush: { tool, size, setTool, resize } }: ReturnType<
        typeof useMapPainting
    >
) {
    return (
        <>
            <label>
                Map tool<select
                    value={tool}
                    onChange={(e) => setTool(tools.find((t) => t === e.target.value) ?? tool)}
                >
                    {tools.map((t) => <option key={t}>{t}</option>)}
                </select>
            </label>
            {tool !== 'Fill' && (
                <label>
                    Brush width<select value={size} onChange={(e) => resize(Number(e.target.value))}>
                        {[1, 3, 5, 9].map((n) => <option key={n} value={n}>{n} cells</option>)}
                    </select>
                </label>
            )}
            <MaterialSlider
                name="Blend edges"
                current={map.blend}
                min={0}
                max={100}
                step={1}
                unit="%"
                onCommit={(blend) => commit({ ...current, blend })}
            />
            <div className="row">
                <button disabled={!index} onClick={() => select(index - 1)}>Undo stroke</button>
                <button disabled={index === history.length - 1} onClick={() => select(index + 1)}>
                    Redo stroke
                </button>
            </div>
            <small>Restore reveals the original landscape.</small>
        </>
    );
}

function BrushFootprint({ size, cursor }: { readonly size: number; readonly cursor: number; }) {
    const mask = computeStroke(Array<number>(AREA).fill(0), {
        points: [cursor],
        ink: 1,
        tool: 'Brush',
        size,
        round: true
    });
    return (
        <svg className="map-footprint" role="img" aria-label="Brush footprint" viewBox="0 0 64 64">
            {mask.map((value, pixel) =>
                value
                    ? <rect key={pixel} x={pixel % GRID_SIZE} y={Math.floor(pixel / GRID_SIZE)} width={1} height={1} />
                    : null
            )}
        </svg>
    );
}

function useMapHistory(generation: MapProps['generation'], layer: keyof typeof layers) {
    const [history, setHistory] = useState<MapRevision[]>(
        () => [{ map: generation.map ?? emptyMap(), point: undefined }]
    );
    const [index, select] = useState(0);
    const current = history[index].map;
    function commit(next: WorldMap, point = history[index].point) {
        if (next.blend === current.blend && next[layer].every((v, i) => v === current[layer][i])) {
            return;
        }
        const stack = [...history.slice(Math.max(0, index - 39), index + 1), { map: next, point }];
        setHistory(stack);
        select(stack.length - 1);
    }
    return { history, index, select, current, commit };
}
