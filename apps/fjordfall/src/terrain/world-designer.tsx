import { RotateCcw, RotateCw, Shuffle, ZoomIn, ZoomOut } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { GRID_SIZE } from '../drawing/extrusion.ts';
import { PresetLibrary } from '../library/preset-library.tsx';
import { MaterialSlider } from '../materials/material-slider.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { Quality } from '../scene/graphics-quality.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import { createWorld } from '../world/fjord-world.ts';
import { DayCycle } from './day-cycle.tsx';
import { LandscapePreview } from './landscape-preview.tsx';
import { climates, createTerrain, landscapes, sizes, type Generation, type Terrain } from './landscapes.ts';
import { MapPainter } from './map-painter.tsx';
import { designTerrain } from './starter-terrain.ts';
import { isTemplateFile, readTemplateFile, type TemplateFile } from './template-file.ts';
import './world-designer.css';

interface DesignerProps {
    readonly active: boolean;
    readonly locked: boolean;
    readonly quality: Quality;
    readonly create: (terrain: Terrain) => void;
}
const previewPhases = { Noon: 0, Sunset: .25, Midnight: .5, Sunrise: .75 };
const weather = ['Clear', 'Rain', 'Snow'] as const;
const initial: Generation = { mountains: 50, water: 50, islands: 50, vegetation: 30, climate: 'Mild' };
export function WorldDesigner({ active, locked, quality, create }: DesignerProps) {
    const [mark, markCell] = useState<number>();
    const [atStart, showStart] = useState(true);
    const [drawing, draw] = useState(false);
    const [ready, finish] = useState<Terrain>();
    const [landscape, choose] = useState<Terrain['landscape']>('Fjordfall');
    const [size, resize] = useState<Terrain['size']>(256);
    const [seed, setSeed] = useState('7');
    const [overrides, change] = useState<Partial<Generation>>({});
    const settings = useMemo<Generation>(() => ({
        ...initial,
        climate: landscape === 'Snowlands' ? 'Polar' : initial.climate,
        vegetation: landscape === 'Blank world' ? 0 : initial.vegetation,
        ...overrides
    }), [landscape, overrides]);
    const [sky, setSky] = useState<Terrain['weather']>('Clear');
    const [night, setNight] = useState(false);
    const [minutes, setMinutes] = useState<Terrain['dayCycleMinutes']>();
    const [light, setLight] = useState('Start');
    const scene = useRef<FjordScene | null>(null);
    const draft = { landscape, size, seed, overrides, sky, night, minutes, mark, atStart };
    const [previous, remember] = useState<typeof draft>();
    function restore(design: typeof draft) {
        choose(design.landscape);
        resize(design.size);
        setSeed(design.seed);
        change(design.overrides);
        setSky(design.sky);
        setNight(design.night);
        setMinutes(design.minutes);
        setLight('Start');
        markCell(design.mark);
        showStart(design.atStart);
    }
    const valid = /^\d+$/.test(seed) && Number(seed) <= 2147483647;
    const value = valid ? Number(seed) : 0;
    const terrain = useMemo(
        () =>
            active
                ? designTerrain({ ...createTerrain(landscape, size, value), generation: settings, fog: 12 })
                : createTerrain(landscape, size, value),
        [
            active,
            landscape,
            size,
            value,
            settings
        ]
    );
    const world = useMemo(
        () => ({
            ...createWorld('preview'),
            terrain: { ...terrain, weather: sky, night, ...(minutes ? { dayCycleMinutes: minutes } : {}) }
        }),
        [
            terrain,
            sky,
            minutes,
            night
        ]
    );
    if (drawing) {
        return (
            <MapPainter
                active={active}
                terrain={terrain}
                generation={settings}
                cancel={() => draw(false)}
                apply={(map, cell) => {
                    markCell(cell);
                    showStart(cell === undefined);
                    change({ ...overrides, map });
                    draw(false);
                }}
            />
        );
    }
    if (!active) {
        return null;
    }
    function center(next: FjordScene, spawn: boolean) {
        if (spawn || mark === undefined) {
            next.survey({ x: 0, z: 10 });
            return;
        }
        next.survey({
            x: ((mark % GRID_SIZE + .5) / GRID_SIZE - .5) * size,
            z: ((Math.floor(mark / GRID_SIZE) + .5) / GRID_SIZE - .5) * size
        });
    }
    function start(next: FjordScene) {
        const fresh = scene.current !== next;
        if (fresh) {
            scene.current = next;
            next.onTerrainReady = finish;
            next.show([], '', false);
            next.orbit(.55, .08, 2.2);
        }
        if (fresh || ready !== world.terrain) {
            center(next, atStart);
        }
        const phase = Object.entries(previewPhases).find(([name]) => name === light)?.[1];
        const offset = phase === undefined ? 0 : (phase + (night ? .5 : 0)) % 1;
        return () => next.previewTime(offset * (minutes ?? 0) * 60);
    }
    function slider(key: Exclude<keyof Generation, 'climate' | 'map'>, name: string) {
        return (
            <MaterialSlider
                name={name}
                min={0}
                max={100}
                step={1}
                unit="%"
                current={settings[key]}
                onCommit={(n) => change({ ...overrides, [key]: n })}
            />
        );
    }
    return (
        <>
            <div className="world-designer">
                <div className="survey">
                    <div
                        className="survey-view"
                        role="region"
                        aria-label="Landscape preview"
                        aria-busy={ready !== world.terrain}
                        onPointerDown={(event) => {
                            if (event.target instanceof HTMLCanvasElement) {
                                event.currentTarget.setPointerCapture(event.pointerId);
                            }
                        }}
                        onPointerMove={(event) => {
                            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                                scene.current?.orbit(-event.movementX * .009, event.movementY * .009, 1);
                            }
                        }}
                    >
                        <PreviewCanvas world={world} quality={quality} rate={0} label="World preview" start={start}>
                            {ready !== world.terrain && (
                                <div className="survey-loading">
                                    <LandscapePreview terrain={world.terrain} />
                                    <span>Building preview…</span>
                                </div>
                            )}
                            {sky !== 'Clear' && (
                                <div className={'weather ' + sky} role="img" aria-label={sky + ' preview'} />
                            )}
                        </PreviewCanvas>
                    </div>
                    <div className="row">
                        {mark !== undefined && (
                            <button
                                onClick={() => {
                                    if (scene.current) {
                                        center(scene.current, !atStart);
                                    }
                                    showStart(!atStart);
                                }}
                            >
                                {atStart ? 'View last stroke' : 'View start'}
                            </button>
                        )}
                        <button aria-label="Rotate left" onClick={() => scene.current?.orbit(-Math.PI / 4, 0, 1)}>
                            <RotateCcw />
                        </button>
                        <button aria-label="Rotate right" onClick={() => scene.current?.orbit(Math.PI / 4, 0, 1)}>
                            <RotateCw />
                        </button>
                        <button aria-label="Zoom out" onClick={() => scene.current?.orbit(0, 0, 1.22)}>
                            <ZoomOut />
                        </button>
                        <button aria-label="Zoom in" onClick={() => scene.current?.orbit(0, 0, 1 / 1.22)}>
                            <ZoomIn />
                        </button>
                    </div>
                </div>
                <div className="generation">
                    <label>
                        Landscape type<select
                            value={landscape}
                            onChange={(e) => {
                                const next = landscapes.find((n) => n === e.target.value);
                                if (next) {
                                    choose(next);
                                }
                            }}
                        >
                            {landscapes.map((name) => <option key={name}>{name}</option>)}
                        </select>
                    </label>
                    <label>
                        World size<select
                            value={size}
                            onChange={(e) => resize(sizes.find((n) => n === Number(e.target.value)) ?? size)}
                        >
                            {sizes.map((n) => <option key={n} value={n}>{n} m</option>)}
                        </select>
                    </label>
                    <div className="row seed-control">
                        <label>
                            World seed<input
                                type="number"
                                min={0}
                                max={2147483647}
                                value={seed}
                                aria-invalid={!valid}
                                onChange={(e) => setSeed(e.target.value)}
                            />
                        </label>
                        <button
                            aria-label="Randomize seed"
                            onClick={() =>
                                setSeed(String((value + 1 + Math.floor(Math.random() * 2147483647)) % 2147483648))}
                        >
                            <Shuffle />
                        </button>
                    </div>
                    {!valid && <small role="alert">Use a whole number from 0 to 2147483647.</small>}
                    <label>
                        Climate<select
                            value={settings.climate}
                            onChange={(e) =>
                                change({
                                    ...overrides,
                                    climate: climates.find((c) => c === e.target.value) ?? settings.climate
                                })}
                        >
                            {climates.map((c) => <option key={c}>{c}</option>)}
                        </select>
                    </label>
                    <label>
                        Time of day<select
                            value={night ? 'Night' : 'Day'}
                            onChange={(e) => {
                                setNight(e.target.value === 'Night');
                                setLight('Start');
                            }}
                        >
                            <option>Day</option>
                            <option>Night</option>
                        </select>
                    </label>
                    <DayCycle
                        minutes={minutes}
                        change={(value) => {
                            setMinutes(value);
                            setLight('Start');
                        }}
                    />
                    {minutes && (
                        <label>
                            Preview light<select value={light} onChange={(e) => setLight(e.target.value)}>
                                <option>Start</option>
                                {Object.keys(previewPhases).map((name) => <option key={name}>{name}</option>)}
                            </select>
                        </label>
                    )}
                    <label>
                        Weather<select
                            value={sky}
                            onChange={(e) => setSky(weather.find((w) => w === e.target.value) ?? sky)}
                        >
                            {weather.map((w) => <option key={w}>{w}</option>)}
                        </select>
                    </label>
                    <div className="relief-controls">
                        {landscape !== 'Blank world' && (
                            <>
                                {slider('mountains', 'Mountains')}
                                {slider('water', landscape === 'Sky Islands' ? 'Island gaps' : 'Water')}
                                {slider(
                                    'islands',
                                    landscape === 'Sky Islands' || landscape === 'Archipelago'
                                        ? 'Islands'
                                        : 'Ridges'
                                )}
                            </>
                        )}
                        {slider('vegetation', 'Vegetation')}
                    </div>
                </div>
            </div>
            {previous && (
                <button
                    onClick={() => {
                        restore(previous);
                        remember(undefined);
                    }}
                >
                    Undo template
                </button>
            )}
            <div className="row map-actions">
                <button
                    onClick={() => {
                        finish(undefined);
                        draw(true);
                    }}
                >
                    Draw map
                </button>
                <PresetLibrary<TemplateFile>
                    collection="templates"
                    validate={isTemplateFile}
                    readFile={readTemplateFile}
                    create={(name) => ({
                        name,
                        format: 'fjordfall-template-v1',
                        landscape,
                        size,
                        seed: valid ? value : -1,
                        generation: settings,
                        ...(minutes ? { dayCycleMinutes: minutes } : {}),
                        night,
                        weather: sky
                    })}
                    describe={(file) => (
                        <small>
                            {file.landscape} · {file.size} m · Seed {file.seed} · {file.weather} ·{' '}
                            {file.night ? 'Night' : 'Day'}
                            {file.dayCycleMinutes ? ' · ' + file.dayCycleMinutes + ' min cycle' : ''}
                            {file.generation.map ? ' · Painted map' : ''}
                        </small>
                    )}
                    apply={(file) => {
                        remember(draft);
                        restore({
                            landscape: file.landscape,
                            size: file.size,
                            seed: String(file.seed),
                            overrides: file.generation,
                            sky: file.weather,
                            night: file.night,
                            minutes: file.dayCycleMinutes,
                            mark: undefined,
                            atStart: true
                        });
                    }}
                />
                <button className="primary" disabled={!valid || locked} onClick={() => create(world.terrain)}>
                    Create world
                </button>
            </div>
        </>
    );
}
