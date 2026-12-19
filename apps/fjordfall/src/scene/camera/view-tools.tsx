import {
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import { selectInRectangle } from '../../controls/build/build-selection.ts';
import { horizontalSides, resolveDrawingSide } from '../../layers/block-projections.ts';
import { ViewOptions } from '../../layers/view-options.tsx';
import type { Studio } from '../../world/studio.ts';
import { canTryRoundBody } from '../../world/studio/outline-preview.ts';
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

function CameraPresets({ scene, view }: Pick<Props, 'scene'> & { view: CameraView | 'Free'; }) {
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

function ViewCube(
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

function useFocusKey(scene: FjordScene, item: Studio['selection']) {
    useEffect(() => {
        if (!item) {
            return;
        }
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
            scene.focus(item);
        }
        window.addEventListener('keydown', focus);
        return () => window.removeEventListener('keydown', focus);
    }, [item, scene]);
}

export function ViewTools({ scene, studio, open, show }: Props & CameraMenu) {
    const { mode, pending, target, outline, multi } = studio.snapshot();
    const item = target || multi ? undefined : pending ?? outline?.model ?? studio.selection;
    useFocusKey(scene, item);
    if (mode === 'Create' && !target) {
        return <WorkshopCamera item={item} scene={scene} studio={studio} open={open} show={show} />;
    }
    return (
        <>
            <div className="view-tools">
                {(mode === 'Build' || target) && <button onClick={() => scene.focus(undefined)}>View</button>}
                {multi && (
                    <button onClick={() => selectInRectangle({ studio, scene })}>
                        Select visible
                    </button>
                )}
                {item && <button title="Focus (F)" onClick={() => scene.focus(item)}>Focus</button>}
                <button aria-label="Zoom in" onClick={() => scene.orbit(0, 0, 0.75)}>+</button>
                <button aria-label="Zoom out" onClick={() => scene.orbit(0, 0, 1.4)}>−</button>
                {pending && (
                    <select
                        aria-label="Placement angle"
                        value=""
                        onChange={(event) => {
                            const angle = event.target.value;
                            if (angle === 'Top' || angle === 'Right' || angle === '3D') {
                                scene.focus(pending);
                                scene.snap(angle);
                            }
                        }}
                    >
                        <option disabled value="">Angle</option>
                        <option value="Top">Top</option>
                        <option value="Right">Side</option>
                        <option value="3D">3D</option>
                    </select>
                )}
                {multi && <small role="status">{multi.length} selected</small>}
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

interface WorkshopCameraProps extends Props, CameraMenu {
    readonly item: Studio['selection'];
}

type FocusHint = 'new' | 'showing' | 'seen';
interface ShortcutProps extends Pick<WorkshopCameraProps, 'scene' | 'studio' | 'open' | 'item'> {
    readonly view: CameraView | 'Free';
    readonly hint: FocusHint;
    readonly seen: () => void;
}

function WorkshopShortcuts({ scene, studio, open, item, hint, seen, view }: ShortcutProps) {
    const { draftSource, outline, tool } = studio.snapshot();
    const polish = useMemo(() => item && draftSource && !outline && canTryRoundBody(item, draftSource), [
        item,
        draftSource,
        outline
    ]);
    const painted = item && resolveDrawingSide(item.forward);
    const angle = view === painted
        ? { label: '3D angle', view: '3D' as const }
        : { label: 'Painted side', view: painted };

    return (
        <>
            {polish && !open && !studio.room && tool === 'Orbit' && hint !== 'showing' && (
                <>
                    <button
                        className="polish-shape"
                        style={{ bottom: 52 }}
                        onClick={() => studio.outline('try shapes')}
                    >
                        Try shapes
                    </button>
                    <button aria-label="Polish 3D" className="polish-shape" onClick={() => studio.outline('polish')}>
                        ✦ Polish 3D
                    </button>
                </>
            )}
            {angle.view && !open && (
                <button
                    className="painted-side"
                    onClick={() => {
                        seen();
                        scene.snap(angle.view!);
                    }}
                >
                    {angle.label}
                </button>
            )}
            {hint === 'showing' && !open && painted && view === '3D' && (
                <small role="status" className="focus-return">Tap Painted side to see your drawing again.</small>
            )}
        </>
    );
}

function WorkshopCamera({ scene, studio, open, show, item }: WorkshopCameraProps) {
    const cube = useRef<HTMLDivElement>(null);
    const view = useCameraView(scene, cube);
    const camera = { scene, studio, open, view };
    const [hint, setHint] = useState<FocusHint>('new');
    useEffect(() => {
        if (hint === 'showing') {
            const timer = window.setTimeout(() => setHint('seen'), 5500);
            return () => window.clearTimeout(timer);
        }
    }, [hint]);
    const trigger = useRef<HTMLButtonElement>(null);
    function close() {
        show(false);
        trigger.current?.focus();
    }
    function replay() {
        if (item) {
            close();
            scene.replayDrawing(item.id);
        }
    }
    return (
        <div
            className="workshop-camera"
            onKeyDown={(event) => {
                if (open && event.key === 'Escape') {
                    event.preventDefault();
                    close();
                }
            }}
        >
            <WorkshopShortcuts {...camera} item={item} hint={hint} seen={() => setHint('seen')} />
            <div className="camera-trigger">
                <button
                    title="Focus (F)"
                    onClick={() => {
                        scene.focus(item);
                        if (hint === 'new' && item) {
                            setHint('showing');
                        }
                    }}
                >
                    Focus
                </button>
                <button ref={trigger} aria-expanded={open} aria-label="Camera" onClick={() => show(!open)}>
                    Camera
                    <output aria-label="Camera view">{view}</output>
                </button>
            </div>
            <AnglePanel {...camera} cube={cube} replay={item ? replay : undefined} close={close} />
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

interface PanelProps extends Props, CubeProps {
    readonly open: boolean;
    readonly view: CameraView | 'Free';
    readonly close: () => void;
    readonly replay: (() => void) | undefined;
}
function AnglePanel({ open, scene, studio, cube, view, replay, close }: PanelProps) {
    return (
        <section aria-label="Camera controls" hidden={!open}>
            <ViewCube scene={scene} studio={studio} cube={cube} view={view}>
                {replay && <button onClick={replay}>Replay</button>}
                <button onClick={close}>Done</button>
            </ViewCube>
            <div className="camera-adjustments">
                <CameraPresets scene={scene} view={view} />
                <ForwardControls scene={scene} studio={studio} view={view} />
                <CameraModes scene={scene} studio={studio} />
                <CameraDirections scene={scene} />
            </div>
        </section>
    );
}
