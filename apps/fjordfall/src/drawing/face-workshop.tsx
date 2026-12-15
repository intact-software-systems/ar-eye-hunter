import { Eye, FlipHorizontal2 } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';

import { PartColours, partColours } from '../abilities/part-colours.tsx';
import { projectBlocks, resolveDrawingSide } from '../layers/block-projections.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import type { FaceDesign, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { isExposedFace } from './block-mount.ts';
import { MountPicker } from './mount-picker.tsx';
import './face-workshop.css';

interface FaceProps {
    readonly studio: Studio;
    readonly source: WorldObject;
}

interface SessionProps extends FaceProps {
    readonly close: () => void;
    readonly back?: () => void;
}

function newFace(face: number): FaceDesign {
    return { version: 1, face, personality: 'Curious', style: 'Eye', tint: partColours.Aqua, flip: false };
}

function suggestFace(source: WorldObject): FaceDesign | undefined {
    if (source.faceDesign) {
        return source.faceDesign;
    }
    const view = projectBlocks(source)[resolveDrawingSide(source.forward)];
    let best = Infinity;
    let face;
    for (const [point, block] of view.blocks.entries()) {
        const x = point % view.width + .5 - view.width / 2;
        const y = Math.floor(point / view.width) + .5 - view.height * .4;
        const distance = x * x + y * y;
        const candidate = block * 6 + view.face;
        if (distance < best && isExposedFace(candidate, view.volume.cells)) {
            face = candidate;
            best = distance;
        }
    }
    if (face !== undefined) {
        return newFace(face);
    }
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
                <Eye />Face
            </button>
            <dialog ref={dialog} className="swim-workshop" aria-label="Face" onClose={() => show(false)}>
                {open && <FaceWorkshop {...props} close={() => dialog.current?.close()} />}
            </dialog>
        </>
    );
}

export function FaceWorkshop({ studio, source, close, back }: SessionProps) {
    const [original] = useState(source);
    const [design, change] = useState(() => suggestFace(original));
    const [picking, pick] = useState(!design);
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [error, report] = useState('');
    const item = useMemo(() => ({ ...original, faceDesign: design }), [original, design]);
    const start = useCallback((scene: FjordScene) => scene.startFacePreview(item), [item]);
    const view = studio.snapshot();
    const stale = studio.room || view.mode !== 'Create' || view.draft !== original || view.pending || view.revision;
    const disabled = !!stale || view.busy || view.draftSaving || view.status !== 'Saved' || studio.savingPlacement;
    function save(next: WorldObject) {
        if (disabled || studio.snapshot() !== view) {
            return;
        }
        if (studio.update(next)) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not save this face.');
        }
    }
    function mount(face: number) {
        change(
            design
                ? { ...design, face }
                : newFace(face)
        );
        pick(false);
    }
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
                    rate={paused ? 0 : 1}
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
                        <>
                            <div className="row">
                                <button onClick={() => pick(true)}>Pick spot</button>
                                <button
                                    aria-pressed={design.flip}
                                    onClick={() => change({ ...design, flip: !design.flip })}
                                >
                                    <FlipHorizontal2 aria-hidden="true" />Flip
                                </button>
                                <button onClick={() => pause(!paused)}>
                                    {paused ? 'Resume preview' : 'Pause preview'}
                                </button>
                            </div>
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
                            <div className="row">
                                {original.faceDesign && (
                                    <button
                                        disabled={disabled}
                                        onClick={() => {
                                            const { faceDesign, ...plain } = original;
                                            save(plain);
                                        }}
                                    >
                                        Remove face
                                    </button>
                                )}
                                <button className="primary" disabled={disabled} onClick={() => save(item)}>
                                    Keep face
                                </button>
                            </div>
                        </>
                    )}
                {(stale || error) && <small role="alert">{stale ? 'Drawing changed. Reopen Face.' : error}</small>}
            </div>
        </div>
    );
}
