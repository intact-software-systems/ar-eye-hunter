import {
    RotateCcw,
    RotateCw,
    ZoomIn,
    ZoomOut
} from 'lucide-react';
import {
    useMemo,
    useRef,
    useState,
    type RefObject
} from 'react';

import { GRID_SIZE } from '../../drawing/extrusion.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { Quality } from '../../scene/graphics-quality.ts';
import { computePrecipitation } from '../../scene/landscape/daylight.ts';
import { PreviewCanvas } from '../../scene/preview-canvas.tsx';
import { createWorld, type FjordWorld } from '../../world/fjord-world.ts';
import { LandscapePreview } from '../landscape-preview.tsx';
import type { Terrain } from '../landscapes.ts';

interface SurveyPosition {
    readonly mark: number | undefined;
    readonly atStart: boolean;
    readonly showStart: (atStart: boolean) => void;
}

interface SurveyProps extends SurveyPosition {
    readonly light: string;
    readonly terrain: Terrain;
    readonly quality: Quality;
}

interface SurveyViewProps {
    readonly scene: RefObject<FjordScene | null>;
    readonly world: FjordWorld & { readonly terrain: Terrain; };
    readonly quality: Quality;
    readonly start: (scene: FjordScene) => () => void;
    readonly loading: boolean;
    readonly seconds: number;
    readonly showStars: boolean;
}

export const previewPhases = { Noon: 0, Sunset: .25, Midnight: .5, Sunrise: .75 };
export function LandscapeSurvey({ mark, atStart, showStart, light, terrain, quality }: SurveyProps) {
    const { dayCycleMinutes: minutes, night, size, weather } = terrain;
    const [ready, finish] = useState<Terrain>();
    const scene = useRef<FjordScene | null>(null);
    const world = useMemo(() => ({ ...createWorld('preview'), terrain }), [terrain]);
    const phase = Object.entries(previewPhases).find(([name]) => name === light)?.[1];
    const offset = phase === undefined ? 0 : (phase + (night ? .5 : 0)) % 1;
    const seconds = offset * (minutes ?? 0) * 60;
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

        return () => next.previewTime(seconds);
    }
    return (
        <div className="survey">
            <SurveyView
                scene={scene}
                world={world}
                quality={quality}
                start={start}
                loading={ready !== terrain}
                seconds={seconds}
                showStars={weather === 'Falling stars' && (phase === undefined ? night : phase === .5)}
            />
            <SurveyButtons scene={scene} mark={mark} atStart={atStart} showStart={showStart} center={center} />
        </div>
    );
}

function SurveyButtons(
    { scene, mark, atStart, showStart, center }: SurveyPosition & {
        readonly scene: RefObject<FjordScene | null>;
        readonly center: (scene: FjordScene, spawn: boolean) => void;
    }
) {
    return (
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
    );
}

function SurveyView({ scene, world, quality, start, loading, seconds, showStars }: SurveyViewProps) {
    const { weather } = world.terrain;
    const precipitation = computePrecipitation(weather, seconds);
    return (
        <div
            className="survey-view"
            role="region"
            aria-label="Landscape preview"
            aria-busy={loading}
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
                {loading && (
                    <div className="survey-loading">
                        <LandscapePreview terrain={world.terrain} />
                        <span>Building preview…</span>
                    </div>
                )}

                {precipitation !== 'Clear' && (
                    <div className={'weather ' + precipitation} role="img" aria-label={weather + ' preview'} />
                )}
                {showStars && <div className="star-trails" role="img" aria-label="Falling stars preview" />}
            </PreviewCanvas>
        </div>
    );
}
