import { Eye, FlipHorizontal2 } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { PartColours } from '../abilities/part-colours.tsx';
import { pipEyes } from '../scene/face/face-expression.ts';
import type { ButterflyTarget } from '../scene/face/face-preview.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import type { FaceDesign, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { ExpressionDetails } from './expression-details.tsx';
import { computeVolume, resolveFaceInk } from './extrusion.ts';
import { changeEyeStyle, eyeStyles } from './face-details.ts';
import { MountPicker } from './mount-picker.tsx';
import { newFace, suggestFace } from './suggest-face.ts';
import './face-workshop.css';

interface FaceProps {
    readonly studio: Studio;
    readonly source: WorldObject;
}

interface SessionProps extends FaceProps {
    readonly close: () => void;
    readonly borrow?: (item: WorldObject) => void;
    readonly back?: () => void;
}

export function EditFace(props: FaceProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, show] = useState(false);
    return (
        <>
            <button
                onClick={() => {
                    show(true);
                    dialog.current!.showModal();
                }}
            >
                <Eye />Expression
            </button>
            <dialog ref={dialog} className="swim-workshop" aria-label="Face" onClose={() => show(false)}>
                {open && <FaceWorkshop {...props} close={() => dialog.current?.close()} />}
            </dialog>
        </>
    );
}

function useFaceSession({ studio, source, close, borrow }: SessionProps) {
    const [original] = useState(source);
    function resolveInitialDesign(face: FaceDesign) {
        return borrow ? { version: 1 as const, face: face.face, ...pipEyes } : face;
    }
    const [design, change] = useState(() => {
        const suggested = suggestFace(original);
        return suggested && resolveInitialDesign(suggested);
    });
    const [picking, pick] = useState(!design);
    const [error, report] = useState('');
    const item = useMemo(() => ({ ...original, faceDesign: design }), [original, design]);

    const view = studio.snapshot();
    const stale = studio.room || view.pending || view.revision ||
        (borrow ? view.mode !== 'Play' : view.mode !== 'Create' || view.draft !== original);
    const disabled = !!stale || view.busy || view.draftSaving || view.status !== 'Saved' || studio.savingPlacement;
    function save(next: WorldObject) {
        if (disabled || studio.snapshot() !== view) {
            return;
        }
        if (borrow) {
            borrow(next);
        }
        else if (studio.update(next)) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not save this face.');
        }
    }
    function mount(face: number) {
        change(design ? { ...design, face } : resolveInitialDesign(newFace(face)));
        pick(false);
    }
    function remove() {
        const { faceDesign, ...plain } = original;
        save(plain);
    }
    return {
        original,
        design,
        change,
        picking,
        pick,
        item,
        view,
        stale,
        disabled,
        mount,
        error,
        replacesFace: !!borrow && !!original.faceDesign,
        remove: borrow ? undefined : remove,
        keep: () => save(item)
    };
}

function useReducedMotion() {
    const [motion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'));
    const [reduced, reduce] = useState(motion.matches);
    useEffect(() => {
        const sync = () => reduce(motion.matches);
        motion.addEventListener('change', sync);
        return () => motion.removeEventListener('change', sync);
    }, [motion]);
    return reduced;
}

function useButterflyGuide(item: WorldObject) {
    const [target, guide] = useState<ButterflyTarget>();
    const start = useCallback((scene: FjordScene) => scene.startFacePreview(item, target), [item, target]);
    const instruction = !target
        ? 'Tap to guide the butterfly'
        : target.x < -.2
        ? 'Butterfly left'
        : target.x > .2
        ? 'Butterfly right'
        : 'Butterfly centre';
    function point(event: React.MouseEvent) {
        if (!(event.target instanceof HTMLCanvasElement)) {
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const axis = (offset: number, extent: number) => Math.min(.89, Math.max(-.89, offset * 2 / extent - 1));
        const x = axis(event.clientX - rect.left, rect.width);
        const y = -axis(event.clientY - rect.top, rect.height);
        guide(target && Math.hypot(target.x - x, target.y - y) < .14 ? undefined : { x, y });
    }
    function move(event: React.KeyboardEvent) {
        if (event.target !== event.currentTarget) {
            return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            guide({ x: event.key === 'ArrowLeft' ? -.7 : .7, y: .2 });
        }
        else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            guide(undefined);
        }
    }
    return { start, point, move, instruction };
}

export function FaceWorkshop(props: SessionProps) {
    const { studio, back, close } = props;
    const session = useFaceSession(props);
    const { design, picking, item, view, stale, error } = session;
    const butterfly = useButterflyGuide(item);
    const reduced = useReducedMotion();
    const [paused, pause] = useState(false);
    return (
        <div className="face-workshop">
            <div className="row">
                {back && <button onClick={back}>Back</button>}
                <strong>Face</strong>
                <button onClick={close}>Cancel</button>
            </div>
            <div
                className="swim-window"
                role="group"
                aria-label="Guide butterfly with arrows, Enter to reset"
                tabIndex={design ? 0 : undefined}
                onClick={design ? butterfly.point : undefined}
                onKeyDown={design ? butterfly.move : undefined}
            >
                <PreviewCanvas
                    world={view.world}
                    quality={studio.graphics.choice}
                    rate={reduced || paused ? 0 : 1}
                    start={butterfly.start}
                    label="Face preview"
                >
                    {design && <small className="guide-hint" role="status">{butterfly.instruction}</small>}
                </PreviewCanvas>
            </div>
            <div className="face-options">
                {picking || !design
                    ? <FaceTarget session={session} />
                    : (
                        <FaceControls design={design} session={session}>
                            {reduced ? <small>Still preview</small> : (
                                <button onClick={() => pause(!paused)}>
                                    {paused ? 'Resume preview' : 'Pause preview'}
                                </button>
                            )}
                        </FaceControls>
                    )}
                {(stale || error) && <small role="alert">{stale ? 'Drawing changed. Reopen Face.' : error}</small>}
            </div>
        </div>
    );
}

function FaceTarget({ session }: { readonly session: ReturnType<typeof useFaceSession>; }) {
    const { original, design, pick, mount, change } = session;
    const [eye, choose] = useState(false);
    function select(face: number) {
        if (!eye) {
            mount(face);
            return;
        }
        const ink = resolveFaceInk(computeVolume(original.sketch), Math.floor(face / 6), face % 6);
        const tint = Number.parseInt(original.sketch.palette[ink - 1].colour.slice(1), 16);
        const current = design ? changeEyeStyle(design, 'Eye') : newFace(face);
        change({ ...current, face, tint, eyeDepth: 'Raised', highlight: 'Gleam' });
        pick(false);
    }
    return (
        <>
            <div className="row">
                {session.remove && <button aria-pressed={eye} onClick={() => choose(!eye)}>This is an eye</button>}
                {design && <button onClick={() => pick(false)}>Back to face</button>}
            </div>
            {eye && <small>Tap a dot to raise one blinking eye in its colour.</small>}
            <MountPicker kind="Face" item={original} face={design?.face} select={select} />
        </>
    );
}

interface FaceControlsProps {
    readonly design: FaceDesign;
    readonly session: ReturnType<typeof useFaceSession>;
    readonly children: React.ReactNode;
}

function FaceControls({ design, session, children }: FaceControlsProps) {
    const { change, pick, disabled, original, remove, keep } = session;
    const replacementId = session.replacesFace ? 'pip-face-replacement' : undefined;
    return (
        <>
            <div className="row">
                <button onClick={() => pick(true)}>Pick spot</button>
                <button
                    aria-pressed={design.flip}
                    onClick={() => change({ ...design, flip: !design.flip })}
                >
                    <FlipHorizontal2 aria-hidden="true" />Flip
                </button>
                {children}
            </div>
            <FaceAppearance design={design} change={change} />
            <div className="row">
                {original.faceDesign && remove && <button disabled={disabled} onClick={remove}>Remove face</button>}
                {replacementId && <small id={replacementId}>New eyes replace the face on this copy only.</small>}
                <button className="primary" disabled={disabled} onClick={keep} aria-describedby={replacementId}>
                    Keep face
                </button>
            </div>
        </>
    );
}

interface FaceAppearanceProps {
    readonly design: FaceDesign;
    readonly change: (design: FaceDesign) => void;
}

function gazeCaption({ style, gaze, personality }: FaceDesign) {
    if (style === 'Lid') {
        return 'Blinks over your own paint.';
    }
    if (!gaze || gaze === 'Follow') {
        return personality === 'Curious' ? 'Looks towards visitors.' : 'Looks away when you come close.';
    }
    return 'Looks ' + gaze.toLowerCase() + '.';
}

function FaceAppearance({ design, change }: FaceAppearanceProps) {
    const [details, show] = useState(false);
    if (details) {
        return <ExpressionDetails design={design} change={change} back={() => show(false)} />;
    }
    return (
        <>
            <div className="row">
                {eyeStyles.map((style) => (
                    <button
                        key={style}
                        aria-pressed={style === design.style}
                        onClick={() => change(changeEyeStyle(design, style))}
                    >
                        {style}
                    </button>
                ))}
            </div>
            <div className="row">
                {(['Curious', 'Shy'] as const).map((personality) => (
                    <button
                        key={personality}
                        aria-pressed={personality === design.personality}
                        onClick={() => change({ ...design, personality })}
                    >
                        {personality}
                    </button>
                ))}
                <button onClick={() => show(true)}>Details</button>
            </div>
            <small>{gazeCaption(design)}</small>
            <PartColours
                label="Face colour"
                current={design.tint}
                choose={(tint) => change({ ...design, tint })}
            />
        </>
    );
}
