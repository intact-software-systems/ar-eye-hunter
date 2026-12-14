import { RotateCcw, RotateCw, Shuffle, ZoomIn, ZoomOut } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { MaterialSlider } from '../materials/material-slider.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { Quality } from '../scene/graphics-quality.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import { createWorld } from '../world/fjord-world.ts';
import { LandscapePreview } from './landscape-preview.tsx';
import { climates, createTerrain, landscapes, sizes, type Generation, type Terrain } from './landscapes.ts';
import { designTerrain } from './starter-terrain.ts';
import './world-designer.css';

interface DesignerProps {
    readonly active: boolean;
    readonly locked: boolean;
    readonly quality: Quality;
    readonly create: (terrain: Terrain) => void;
}
const weather = ['Clear', 'Rain', 'Snow'] as const;
const initial: Generation = { mountains: 50, water: 50, islands: 50, vegetation: 30, climate: 'Mild' };
export function WorldDesigner({ active, locked, quality, create }: DesignerProps) {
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
    const scene = useRef<FjordScene | null>(null);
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
    const world = useMemo(() => ({ ...createWorld('preview'), terrain: { ...terrain, weather: sky, night } }), [
        terrain,
        sky,
        night
    ]);
    if (!active) {
        return null;
    }
    function start(next: FjordScene) {
        if (scene.current !== next) {
            scene.current = next;
            next.onTerrainReady = finish;
            next.show([], '', false);
            next.orbit(.55, .08, 2.2);
        }
        return () => next.draw();
    }
    function slider(key: Exclude<keyof Generation, 'climate'>, name: string) {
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
                            onChange={(e) => setNight(e.target.value === 'Night')}
                        >
                            <option>Day</option>
                            <option>Night</option>
                        </select>
                    </label>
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
            <button className="primary" disabled={!valid || locked} onClick={() => create(world.terrain)}>
                Create world
            </button>
        </>
    );
}
