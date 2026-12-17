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

interface CameraMenu {
    readonly open: boolean;
    readonly show: (open: boolean) => void;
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
    cube.style.setProperty('--orbit', 'rotateX(' + -elevation + 'rad) rotateY(' + -yaw + 'rad)');
    // WebKit can paint mirrored rear faces over the front despite backface-visibility.
    const right = Math.sin(yaw) * Math.cos(elevation);
    const front = Math.cos(yaw) * Math.cos(elevation);
    const top = Math.sin(elevation);
    const depth = [front, right, -front, -right, top, -top];
    cube.querySelectorAll('span').forEach((face, index) => {
        face.style.visibility = depth[index] > 1e-8 ? 'visible' : 'hidden';
    });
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

function ViewCube({ scene, studio, cube, view }: Props & CubeProps & { view: CameraView | 'Free'; }) {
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
                    {view}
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
        >
            <div className="angle-cube" ref={cube} aria-hidden="true">
                {faces.map((name, index) => (
                    <span
                        key={name}
                        style={{ transform: 'var(--orbit) ' + rotations[index] + ' translateZ(var(--half))' }}
                    >
                        {name}
                    </span>
                ))}
            </div>
        </div>
    );
}

export function ViewTools({ scene, studio, open, show }: Props & CameraMenu) {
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
    if (mode === 'Create' && !target) {
        return <WorkshopCamera scene={scene} studio={studio} open={open} show={show} />;
    }
    return (
        <>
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

function WorkshopCamera({ scene, studio, open, show }: Props & CameraMenu) {
    const cube = useRef<HTMLDivElement>(null);
    const view = useCameraView(scene, cube);
    const trigger = useRef<HTMLButtonElement>(null);
    const item = studio.selection;
    function close() {
        show(false);
        trigger.current?.focus();
    }
    return (
        <div
            className="workshop-camera"
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    close();
                }
            }}
        >
            <div className="camera-trigger">
                <button title="Focus (F)" onClick={() => scene.focus(item)}>Focus</button>
                <button ref={trigger} aria-expanded={open} aria-label="Camera" onClick={() => show(!open)}>
                    Camera
                    <output aria-label="Camera view">{view}</output>
                </button>
            </div>
            <section aria-label="Camera controls" hidden={!open}>
                <ViewCube scene={scene} studio={studio} cube={cube} view={view} />
                <CameraModes scene={scene} studio={studio} />
                <CameraDirections scene={scene} />
                <button onClick={close}>Done</button>
            </section>
        </div>
    );
}

function CameraModes({ scene, studio }: Props) {
    const { tool, partTool } = studio.snapshot();
    function choose(mode: 'Orbit' | 'Pan') {
        if (partTool && partTool.shape !== 'Orbit') {
            studio.partTool({ ...partTool, shape: 'Orbit' });
        }
        studio.tool(mode);
    }
    return (
        <div className="row">
            {(['Orbit', 'Pan'] as const).map((mode) => (
                <button
                    key={mode}
                    aria-pressed={tool === mode && (!partTool || partTool.shape === 'Orbit')}
                    onClick={() => choose(mode)}
                >
                    {mode}
                </button>
            ))}
            <button aria-label="Zoom in" onClick={() => scene.orbit(0, 0, .75)}>+</button>
            <button aria-label="Zoom out" onClick={() => scene.orbit(0, 0, 1.4)}>−</button>
        </div>
    );
}

function CameraDirections({ scene }: Pick<Props, 'scene'>) {
    return (
        <>
            <div className="row">
                Turn
                <button aria-label="Turn left" onClick={() => scene.orbit(.25, 0, 1)}>←</button>
                <button aria-label="Turn right" onClick={() => scene.orbit(-.25, 0, 1)}>→</button>
                <button aria-label="Turn up" onClick={() => scene.orbit(0, .25, 1)}>↑</button>
                <button aria-label="Turn down" onClick={() => scene.orbit(0, -.25, 1)}>↓</button>
            </div>
            <div className="row">
                Pan
                <button aria-label="Pan left" onClick={() => scene.pinch(-24, 0, 1)}>←</button>
                <button aria-label="Pan right" onClick={() => scene.pinch(24, 0, 1)}>→</button>
                <button aria-label="Pan up" onClick={() => scene.pinch(0, -24, 1)}>↑</button>
                <button aria-label="Pan down" onClick={() => scene.pinch(0, 24, 1)}>↓</button>
            </div>
        </>
    );
}
