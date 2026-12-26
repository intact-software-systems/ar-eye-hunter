import {
    useEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import { horizontalSides } from '../../layers/projection/block-projections.ts';
import { ViewOptions } from '../../layers/projection/view-options.tsx';
import type { Studio } from '../../world/studio.ts';
import type { FjordScene } from '../fjord-scene.ts';
import { cameraViews, type CameraView } from './camera-framing.ts';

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

export function useCameraView(scene: FjordScene, cube: RefObject<HTMLDivElement | null>) {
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

export function CameraPresets({ scene, view }: Pick<Props, 'scene'> & { view: CameraView | 'Free'; }) {
    return (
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
    );
}

export function ViewCube(
    { scene, studio, cube, view, children }: Props & CubeProps & { view: CameraView | 'Free'; children: ReactNode; }
) {
    return (
        <div className="orientation" role="group" aria-label="View cube">
            <CubeDrag scene={scene} cube={cube} />
            <div className="camera-angle">
                <b>{view}</b>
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
            <div className="row">{children}</div>
        </div>
    );
}

export interface CubeProps {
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

export function ForwardControls({ studio, scene, view }: Props & { view: CameraView | 'Free'; }) {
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
