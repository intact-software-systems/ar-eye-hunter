import { Eye, FlipHorizontal2 } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { PartColours, partColours } from '../abilities/part-colours.tsx';
import { projectBlocks, resolveDrawingSide } from '../layers/block-projections.ts';
import { pipEyes } from '../scene/face/face-expression.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import type { FaceDesign, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { isExposedFace } from './block-mount.ts';
import { faceDetails } from './face-details.ts';
import { MountPicker } from './mount-picker.tsx';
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

function newFace(face: number): FaceDesign {
    return { version: 1, face, personality: 'Curious', style: 'Eye', tint: partColours.Aqua, flip: false };
}

export function suggestFace(source: WorldObject): FaceDesign | undefined {
    if (source.faceDesign) {
        return source.faceDesign;
    }
    const projections = projectBlocks(source);
    const drawing = projections[resolveDrawingSide(source.forward)];
    // Reserve half the larger single eye's span even when the visitor starts with a pair.
    const radius = Math.max(drawing.width, drawing.height) * .1;
    const clearance = Math.max(1, radius);
    const view = drawing.height - .5 < radius ? projections.Top : drawing;
    // A hidden upper part may leave only low supports. Keep the highest exposed row eligible.
    const exposed = view.blocks.map((block) => isExposedFace(block * 6 + view.face, view.volume.cells));
    const highestRow = Math.floor(exposed.indexOf(true) / view.width);
    const lowestCenter = view === drawing ? Math.max(highestRow + .5, view.height - clearance) : view.height;
    let best = Infinity;
    let suggested: FaceDesign | undefined;
    for (const [point, block] of view.blocks.entries()) {
        const rowCenter = Math.floor(point / view.width) + .5;
        const candidate = block * 6 + view.face;
        if (rowCenter > lowestCenter || !exposed[point]) {
            continue;
        }
        const x = point % view.width + .5 - view.width / 2;
        const y = rowCenter - view.height * .4;
        const distance = x * x + y * y;
        if (distance < best) {
            suggested = newFace(candidate);
            best = distance;
        }
    }
    return suggested;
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
    const start = useCallback((scene: FjordScene) => scene.startFacePreview(item), [item]);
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
        start,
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

export function FaceWorkshop(props: SessionProps) {
    const { studio, back, close } = props;
    const session = useFaceSession(props);
    const { original, design, picking, pick, start, view, stale, mount, error } = session;
    const reduced = useReducedMotion();
    const [paused, pause] = useState(false);
    return (
        <div className="face-workshop">
            <div className="row">
                {back && <button onClick={back}>Back</button>}
                <strong>Face</strong>
                <button onClick={close}>Cancel</button>
            </div>
            <div className="swim-window">
                <PreviewCanvas
                    world={view.world}
                    quality={studio.graphics.choice}
                    rate={reduced || paused ? 0 : 1}
                    start={start}
                    label="Face preview"
                />
            </div>
            <div className="face-options">
                {picking || !design
                    ? (
                        <>
                            <MountPicker kind="Face" item={original} face={design?.face} select={mount} />
                            {design && <button onClick={() => pick(false)}>Back to face</button>}
                        </>
                    )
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

function FaceAppearance({ design, change }: FaceAppearanceProps) {
    const [details, show] = useState(false);
    if (details) {
        return (
            <>
                <button onClick={() => show(false)}>Back to eyes</button>
                <div className="face-details">
                    <DetailChoice name="brows" label="Brows" design={design} change={change} />
                    <DetailChoice name="nose" label="Nose" design={design} change={change} />
                    <DetailChoice name="mouth" label="Mouth" design={design} change={change} />
                </div>
            </>
        );
    }
    return (
        <>
            <div className="row">
                {(['Eye', 'Pair', 'Lid'] as const).map((style) => (
                    <button
                        key={style}
                        aria-pressed={style === design.style}
                        onClick={() => change({ ...design, style })}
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
            <small>
                {design.style === 'Lid'
                    ? 'Blinks over your own paint.'
                    : design.personality === 'Curious'
                    ? 'Looks towards visitors.'
                    : 'Looks away when you come close.'}
            </small>
            <PartColours
                label="Face colour"
                current={design.tint}
                choose={(tint) => change({ ...design, tint })}
            />
        </>
    );
}

interface DetailProps extends FaceAppearanceProps {
    readonly name: keyof typeof faceDetails;
    readonly label: string;
}

function DetailChoice({ name, label, design, change }: DetailProps) {
    const choices = faceDetails[name];
    function choose(value: string) {
        const { [name]: previous, ...rest } = design;
        const selected = choices.find((choice) => choice === value);
        change(selected ? { ...rest, [name]: selected } : rest);
    }
    return (
        <label>
            {label}
            <select value={design[name] ?? ''} onChange={(event) => choose(event.target.value)}>
                <option value="">None</option>
                {choices.map((choice) => <option key={choice}>{choice}</option>)}
            </select>
        </label>
    );
}
