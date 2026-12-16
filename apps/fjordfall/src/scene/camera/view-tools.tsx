import {
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

import { horizontalSides } from '../../layers/block-projections.ts';
import { ViewOptions } from '../../layers/view-options.tsx';
import type { Studio } from '../../world/studio.ts';
import type { FjordScene } from '../fjord-scene.ts';
import { cameraViews, type CameraView } from './camera-framing.ts';
import './view-tools.css';

interface Props {
    readonly scene: FjordScene;
    readonly studio: Studio;
}

const faces = [...horizontalSides, 'Top', 'Bottom'] as const;
const rotations = [
    'rotateY(0deg)',
    'rotateY(90deg)',
    'rotateY(180deg)',
    'rotateY(-90deg)',
    'rotateX(90deg)',
    'rotateX(-90deg)'
];

function orientCube(cube: HTMLDivElement, yaw: number, elevation: number) {
    // WebKit culls an edge-on parent and can paint the rear buttons above the front ones.
    // Rotate the children and expose only faces and corners on the camera-facing sides.
    cube.style.setProperty('--orbit', 'rotateX(' + -elevation + 'rad) rotateY(' + -yaw + 'rad)');
    cube.style.setProperty('--face-camera', 'rotateY(' + yaw + 'rad) rotateX(' + elevation + 'rad) translateZ(4px)');
    const right = Math.sin(yaw) * Math.cos(elevation);
    const front = Math.cos(yaw) * Math.cos(elevation);
    const top = Math.sin(elevation);
    const depth = [front, right, -front, -right, top, -top];
    const facing = faces.filter((_, index) => depth[index] > 1e-8).map((face) => face.toLowerCase());
    for (const button of Array.from(cube.querySelectorAll('button'))) {
        const sides = button.dataset.sides!;
        button.style.visibility = facing.some((face) => sides.includes(face)) ? 'visible' : 'hidden';
    }
}

function useCameraView(scene: FjordScene, cube: RefObject<HTMLDivElement | null>) {
    const [view, setView] = useState(scene.view);
    useEffect(() => {
        const redraw = () => {
            const { yaw, elevation } = scene.angles;
            if (cube.current) {
                orientCube(cube.current, yaw, elevation);
            }
            setView(scene.view);
        };
        scene.onView = redraw;
        redraw();
        return () => {
            scene.onView = undefined;
        };
    }, [scene, cube]);
    return view;
}

function ViewCube({ scene, studio }: Props) {
    const cube = useRef<HTMLDivElement>(null);
    const view = useCameraView(scene, cube);
    return (
        <>
            <ForwardControls scene={scene} studio={studio} view={view} />
            <div className="presets">
                {(['3D', 'Front', 'Right', 'Top'] as const).map((name) => (
                    <button
                        key={name}
                        aria-pressed={view === name}
                        onClick={() => scene.snap(name)}
                    >
                        {name === 'Right' ? 'Side' : name}
                    </button>
                ))}
            </div>
            <div className="orientation" role="group" aria-label="View cube">
                <CubeDrag scene={scene} cube={cube} />
                <div className="camera-angle">
                    <output aria-label="Camera view">{view}</output>
                    <span>Drawing side</span>
                </div>
                <select
                    aria-label="Choose angle"
                    value={view}
                    onChange={(event) => scene.snap(event.target.value as CameraView)}
                >
                    {view === 'Free' && <option disabled>Free</option>}
                    <ViewOptions views={cameraViews} forward={studio.selection?.forward} />
                </select>
            </div>
        </>
    );
}

interface CubeProps {
    readonly scene: FjordScene;
    readonly cube: RefObject<HTMLDivElement | null>;
}
function CubeDrag({ scene, cube }: CubeProps) {
    const drag = useRef<{ x: number; y: number; distance: number; } | null>(null);
    return (
        <div
            className="cube-zone"
            onPointerDown={(event) => {
                drag.current = { x: event.clientX, y: event.clientY, distance: 0 };
            }}
            onPointerMove={(event) => {
                const point = drag.current;
                if (!point || !event.buttons) {
                    return;
                }
                const x = event.clientX - point.x;
                const y = event.clientY - point.y;
                point.x = event.clientX;
                point.y = event.clientY;
                point.distance += Math.hypot(x, y);
                if (point.distance > 4) {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    scene.orbit(-x / 65, y / 65, 1);
                }
            }}
            onClickCapture={(event) => {
                if (event.detail && (drag.current?.distance ?? 0) > 4) {
                    event.stopPropagation();
                }
            }}
        >
            <CubeFaces cube={cube} scene={scene} />
        </div>
    );
}

function CubeFaces({ scene, cube }: CubeProps) {
    return (
        <div className="angle-cube" ref={cube}>
            {faces.map((name, index) => (
                <button
                    key={name}
                    data-sides={name.toLowerCase()}
                    tabIndex={-1}
                    aria-label={'View ' + name}
                    style={{ transform: 'var(--orbit) ' + rotations[index] + ' translateZ(var(--half))' }}
                    onClick={() => scene.snap(name)}
                >
                    {name}
                </button>
            ))}
            {cameraViews.slice(7).map((name) => (
                <button
                    className="corner"
                    data-sides={name.toLowerCase()}
                    key={name}
                    aria-label={'View ' + name}
                    tabIndex={-1}
                    style={{
                        transform: 'var(--orbit) translate3d(' +
                            [
                                name.includes('left') ? -1 : 1,
                                name.includes('top') ? -1 : 1,
                                name.startsWith('Back') ? -1 : 1
                            ].map((sign) => 'calc(var(--half) * ' + sign + ')').join(',') +
                            ') var(--face-camera)'
                    }}
                    onClick={() => scene.snap(name)}
                />
            ))}
        </div>
    );
}

export function ViewTools({ scene, studio }: Props) {
    const { mode, pending, target } = studio.snapshot();
    const item = target ? undefined : pending ?? studio.selection;
    useEffect(() => {
        function focus(event: KeyboardEvent) {
            if (
                event.key.toLowerCase() !== 'f' || event.ctrlKey || event.metaKey || event.altKey ||
                document.querySelector('dialog[open]')
            ) {
                return;
            }
            if (
                event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable]')
            ) {
                return;
            }
            if (item) {
                scene.focus(item);
            }
        }
        window.addEventListener('keydown', focus);
        return () => window.removeEventListener('keydown', focus);
    }, [item, scene]);
    return (
        <>
            {mode === 'Create' && !target && <ViewCube scene={scene} studio={studio} />}
            <div className="view-tools">
                {(mode === 'Build' || target) && <button onClick={() => scene.focus(undefined)}>Map</button>}
                {item && <button title="Focus (F)" onClick={() => scene.focus(item)}>Focus</button>}
                <button aria-label="Zoom in" onClick={() => scene.orbit(0, 0, 0.75)}>+</button>
                <button aria-label="Zoom out" onClick={() => scene.orbit(0, 0, 1.4)}>−</button>
            </div>
        </>
    );
}

function ForwardControls({ studio, scene, view }: Props & { view: CameraView | 'Free'; }) {
    const item = studio.selection;
    if (!item) {
        return null;
    }
    const direction = faces.findIndex((face) => face === view);
    function rotate(delta: number) {
        if (item && studio.update({ ...item, forward: (item.forward + delta + 4) % 4 })) {
            scene.finishMotion();
        }
    }
    return (
        <div className="forward-tools">
            <button aria-label="Turn forward left" onClick={() => rotate(1)}>↶</button>
            <button disabled={direction < 0 || direction > 3} onClick={() => rotate(direction)}>Set as front</button>
            <button aria-label="Turn forward right" onClick={() => rotate(-1)}>↷</button>
        </div>
    );
}
