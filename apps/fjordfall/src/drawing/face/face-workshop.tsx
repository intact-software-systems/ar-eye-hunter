import { Eye, FlipHorizontal2 } from 'lucide-react';
import { useRef, useState } from 'react';

import { PartColours } from '../../abilities/part-colours.tsx';
import { PreviewCanvas } from '../../scene/preview-canvas.tsx';
import type { FaceDesign } from '../../world/fjord-world.ts';
import { computeVolume, resolveFaceInk } from '../extrusion.ts';
import { MountPicker } from '../mount-picker.tsx';
import { ExpressionDetails } from './expression-details.tsx';
import { changeEyeStyle, eyeStyles } from './face-details.ts';
import { newFace } from './suggest-face.ts';

import './face-workshop.css';
import { useButterflyGuide, useReducedMotion } from './use-butterfly-guide.ts';
import {
    useFaceSession,
    type FaceProps,
    type SessionProps
} from './use-face-session.ts';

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
