import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { AREA, GRID_SIZE } from '../drawing/extrusion.ts';
import { computeStroke } from '../drawing/stroke.ts';
import { MaterialSlider } from '../materials/material-slider.tsx';
import { baseLevel, type Generation, type Terrain } from './landscapes.ts';
import { terrainCell } from './voxel-world.ts';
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
const colours = {
    Grass: '#81c469',
    Sand: '#f5cb75',
    Snow: '#e0f5ff',
    Rock: '#8392a2',
    Water: '#278abb',
    Air: '#23314d',
    Road: '#a08770',
    Wood: '#79482b',
    Leaves: '#306b56'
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
function drawMap(ctx: CanvasRenderingContext2D, world: Terrain, cursor: number) {
    const cell = ctx.canvas.width / GRID_SIZE;
    const step = world.size / GRID_SIZE;
    for (let r = 0; r < GRID_SIZE; r++) {
        const z = Math.floor((r + .5) * step - world.size / 2);
        for (let c = 0; c < GRID_SIZE; c++) {
            const x = Math.floor((c + .5) * step - world.size / 2);
            const height = baseLevel(world, x, z);
            const material = height === -256
                ? 'Air'
                : height < 0 && world.landscape !== 'Sky Islands'
                ? 'Water'
                : terrainCell(world, { x, y: height - 1, z });
            ctx.fillStyle = colours[material];
            ctx.fillRect(c * cell, r * cell, cell, cell);
            const shade = Math.max(-.36, Math.min(.25, (height - baseLevel(world, x - step, z - step)) * .055));
            ctx.fillStyle = shade > 0 ? '#ffffff' : '#0c2236';
            ctx.globalAlpha = Math.abs(shade);
            ctx.fillRect(c * cell, r * cell, cell, cell);
            ctx.globalAlpha = 1;
        }
    }
    const mid = ctx.canvas.width / 2;
    ctx.beginPath();
    ctx.arc(mid, mid + 10 / step * cell, Math.max(6, 6 / step * cell), 0, Math.PI * 2);
    ctx.strokeStyle = '#172237';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.stroke();
    if (ctx.canvas.matches(':focus-visible')) {
        ctx.strokeStyle = '#ff9a36';
        ctx.strokeRect(cursor % GRID_SIZE * cell, Math.floor(cursor / GRID_SIZE) * cell, cell, cell);
    }
}

export function MapPainter({ active, terrain, generation, apply, cancel }: MapProps) {
    const [history, setHistory] = useState<MapRevision[]>(
        () => [{ map: generation.map ?? emptyMap(), point: undefined }]
    );
    const [index, select] = useState(0);
    const [layer, setLayer] = useState<keyof typeof layers>('relief');
    const [ink, paint] = useState(2);
    const [tool, setTool] = useState<typeof tools[number]>('Brush');
    const [size, resize] = useState(5);
    const [cursor, aim] = useState(center);
    const [pending, preview] = useState<WorldMap>();
    const [focused, focus] = useState(false);
    const gesture = useRef<{ id: number; start: number; last: number; map: WorldMap; } | null>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const current = history[index].map;
    const map = pending ?? current;
    useEffect(() => {
        if (!active) {
            discard();
            return;
        }
        const ctx = canvas.current?.getContext('2d');
        if (ctx) {
            drawMap(ctx, { ...terrain, edits: {}, generation: { ...generation, map } }, cursor);
        }
    }, [active, terrain, generation, map, cursor, focused]);
    function commit(next: WorldMap, point = history[index].point) {
        if (next.blend === current.blend && next[layer].every((v, i) => v === current[layer][i])) {
            return;
        }
        const stack = [...history.slice(Math.max(0, index - 39), index + 1), { map: next, point }];
        setHistory(stack);
        select(stack.length - 1);
    }
    function stroke(base: WorldMap, from: number, to: number): WorldMap {
        return { ...base, [layer]: computeStroke(base[layer], { points: [from, to], ink, tool, size, round: true }) };
    }
    function move(event: PointerEvent<HTMLCanvasElement>) {
        const drag = gesture.current;
        if (!drag || drag.id !== event.pointerId) {
            return;
        }
        const cell = point(event);
        if (cell !== drag.last && tool !== 'Fill') {
            drag.map = tool === 'Line' ? stroke(current, drag.start, cell) : stroke(drag.map, drag.last, cell);
            drag.last = cell;
            preview(drag.map);
        }
        return drag.map;
    }
    function discard() {
        gesture.current = null;
        preview(undefined);
    }
    if (!active) {
        return null;
    }
    const sky = terrain.landscape === 'Sky Islands';
    return (
        <>
            <div className="map-painter">
                <div className="map-paper">
                    <canvas
                        width={512}
                        height={512}
                        tabIndex={0}
                        aria-label="Paint world map"
                        aria-describedby="map-hint"
                        ref={canvas}
                        onFocus={() => focus(true)}
                        onBlur={() => focus(false)}
                        onPointerDown={(event) => {
                            if (gesture.current || event.button !== 0) {
                                return;
                            }
                            event.currentTarget.setPointerCapture(event.pointerId);
                            const start = point(event);
                            const map = stroke(current, start, start);
                            gesture.current = { id: event.pointerId, start, last: start, map };
                            preview(map);
                        }}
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
                            const x = cursor % GRID_SIZE;
                            switch (event.key) {
                                case 'ArrowLeft':
                                    if (x > 0) {
                                        aim(cursor - 1);
                                    }
                                    break;
                                case 'ArrowRight':
                                    if (x < GRID_SIZE - 1) {
                                        aim(cursor + 1);
                                    }
                                    break;
                                case 'ArrowDown':
                                    if (cursor + GRID_SIZE < AREA) {
                                        aim(cursor + GRID_SIZE);
                                    }
                                    break;
                                case 'ArrowUp':
                                    if (cursor >= GRID_SIZE) {
                                        aim(cursor - GRID_SIZE);
                                    }
                                    break;
                                case ' ':
                                case 'Enter':
                                    commit(stroke(current, cursor, cursor), cursor);
                                    break;
                                default:
                                    return;
                            }
                            event.preventDefault();
                        }}
                    />
                </div>
                <div className="map-tools">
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
                    <small id="map-hint">
                        Draw or use arrows and Space. The white ring marks your starting area. Restore reveals the
                        original landscape.
                    </small>
                </div>
            </div>
            <div className="row map-actions">
                <button onClick={cancel}>Cancel map</button>
                <button className="primary" onClick={() => apply(current, history[index].point)}>Preview in 3D</button>
            </div>
        </>
    );
}
