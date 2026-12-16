import { useEffect, useRef, useState } from 'react';

import { createSketch } from '../drawing/extrusion.ts';
import { FaceWorkshop } from '../drawing/face-workshop.tsx';
import { QuickSketch } from '../drawing/quick-sketch.tsx';
import type { Drawing } from '../layers/drawing-layers.ts';
import type { LibraryVersion } from '../library/library-version.ts';
import { UseCopy } from '../library/placement/use-copy.tsx';
import { toDrawing } from '../materials/face-paint.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { ResidentPortrait } from '../terrain/resident-choice.tsx';
import { demonstrations, type ResidentName } from '../terrain/residents.ts';
import { createObject, type WorldObject } from '../world/fjord-world.ts';
import { createPlacementDraft } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import { ResidentTrick } from './encounters/resident-trick.tsx';
import type { PlayerInput } from './input/player-input.ts';
import './meet-resident.css';

interface EncounterProps {
    readonly name: ResidentName;
    readonly studio: Studio;
    readonly input: PlayerInput;
    readonly place: (version: string) => void;
}

interface Proposal {
    readonly source: WorldObject;
    readonly drawing: Drawing;
}

interface MeetResidentProps extends EncounterProps {
    readonly canvas: HTMLCanvasElement;
    readonly scene: FjordScene;
}

export function MeetResident({ canvas, scene, ...props }: MeetResidentProps) {
    const [open, show] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        const options = { signal: controller.signal };
        let start: PointerEvent | undefined;
        function stillTapping(event: PointerEvent) {
            return start && event.pointerId === start.pointerId &&
                Math.hypot(start.clientX - event.clientX, start.clientY - event.clientY) <= 8;
        }
        canvas.addEventListener('pointerdown', (event) => {
            start = event.isPrimary && event.button === 0 && !document.pointerLockElement ? event : undefined;
        }, options);
        canvas.addEventListener('pointermove', (event) => {
            if (!stillTapping(event)) {
                start = undefined;
            }
        }, options);
        canvas.addEventListener('pointercancel', () => {
            start = undefined;
        }, options);
        canvas.addEventListener('pointerup', (event) => {
            if (stillTapping(event) && scene.hitsResident({ x: event.clientX, z: event.clientY })) {
                show(true);
            }
            start = undefined;
        }, options);
        return () => controller.abort();
    }, [canvas, scene]);
    return (
        <>
            <button className="resident-prompt" onClick={() => show(true)}>
                <ResidentPortrait name={props.name} />How did you do that?
            </button>
            {open && <ResidentVisit {...props} close={() => show(false)} />}
        </>
    );
}

interface VisitProps extends EncounterProps {
    readonly close: () => void;
}

function ResidentVisit(props: VisitProps) {
    const { input, close } = props;
    const dialog = useRef<HTMLDialogElement>(null);
    const [busy, saving] = useState(false);
    useEffect(() => {
        const node = dialog.current!;
        document.exitPointerLock?.();
        input.clear();
        input.previewing = true;
        node.showModal();
        return () => {
            node.close();
            input.clear();
            input.previewing = false;
        };
    }, [input]);
    return (
        <dialog
            className="swim-workshop resident-visit"
            aria-label={'Meet ' + props.name}
            ref={dialog}
            onCancel={(event) => {
                event.preventDefault();
                if (!busy) {
                    close();
                }
            }}
        >
            <BorrowTrick {...props} busy={busy} saving={saving} />
        </dialog>
    );
}

interface BorrowProps extends VisitProps {
    readonly busy: boolean;
    readonly saving: (busy: boolean) => void;
}

function BorrowTrick({ studio, name, close, place, busy, saving }: BorrowProps) {
    const [drawing, draw] = useState<Drawing>();
    const [proposal, propose] = useState<Proposal>();
    const [saved, showSaved] = useState<LibraryVersion>();
    const [issue, report] = useState('');
    async function keep(item: WorldObject) {
        if (!proposal || busy) {
            return;
        }
        saving(true);
        report('');
        const entry = createPlacementDraft(item, proposal.drawing, studio.nextId());
        const result = await studio.files.writeVersion(entry, 'keep');
        saving(false);
        result.fold(report, showSaved);
    }

    if (saved) {
        return (
            <>
                <strong>Saved in My creations</strong>
                <p>Your draft is safe. Place a copy now or find it in My library later.</p>
                <UseCopy
                    entry={saved}
                    locked={false}
                    draftLabel="Place in this world"
                    actions={{ studio, message: report, close: () => place(saved.id) }}
                />
                <button onClick={close}>Back to {name}</button>
                {issue && <small role="alert">{issue}</small>}
            </>
        );
    }
    if (!proposal) {
        return (
            <DrawingChoice name={name} studio={studio} close={close} propose={propose} drawing={drawing} draw={draw} />
        );
    }
    function back() {
        propose(undefined);
        report('');
    }
    const preview = { studio, source: proposal.source, close, back, borrow: keep };
    return (
        <>
            <div inert={busy}>
                {name === 'Pip' ? <FaceWorkshop {...preview} /> : <ResidentTrick {...preview} name={name} />}
            </div>
            {busy && <small role="status">Saving draft…</small>}
            {issue && <small role="alert">{issue}</small>}
        </>
    );
}

interface ChoiceProps {
    readonly name: ResidentName;
    readonly studio: Studio;
    readonly close: () => void;
    readonly propose: (proposal: Proposal) => void;
    readonly drawing: Drawing | undefined;
    readonly draw: (sketch: Drawing) => void;
}

function DrawingChoice({ studio, name, close, propose, drawing, draw }: ChoiceProps) {
    const { world, draft, draftSource } = studio.snapshot();
    const matches = studio.draftMatchesDrawing;
    function tryDrawing(sketch: Drawing) {
        propose({ source: createObject({ ...world, sketch }, studio.nextId(), { x: 0, z: 0 }), drawing: sketch });
    }

    return (
        <>
            <div className="row">
                <strong>{drawing ? 'Draw something new' : 'Meet ' + name}</strong>
                <button onClick={close}>Cancel</button>
            </div>
            {drawing
                ? (
                    <QuickSketch
                        sketch={drawing}
                        change={draw}
                        next={() => tryDrawing(drawing)}
                        label={name === 'Pip' ? 'Try the eyes' : 'Try the trick'}
                    />
                )
                : (
                    <>
                        <div className="resident-tip">
                            <ResidentPortrait name={name} />
                            <p>{demonstrations[name]}</p>
                        </div>
                        <small>Try it on a private copy. Your original stays as it is.</small>
                        <button className="primary" onClick={() => draw(createSketch())}>
                            Draw something new
                        </button>
                        {!matches && world.sketch.grid.some(Boolean) && (
                            <button onClick={() => tryDrawing(world.sketch)}>Try on my drawing</button>
                        )}
                        {draft && draftSource && (
                            <button onClick={() => propose({ source: draft, drawing: draftSource })}>
                                {matches ? 'Try on my drawing' : 'Try on my 3D draft'}
                            </button>
                        )}
                        {!!world.objects.length && (
                            <details>
                                <summary>Try on a creation</summary>
                                {world.objects.map((source) => (
                                    <button
                                        key={source.id}
                                        onClick={() => propose({ source, drawing: toDrawing(source.sketch) })}
                                    >
                                        <Thumbnail item={source} />
                                        {source.name}
                                    </button>
                                ))}
                            </details>
                        )}
                    </>
                )}
        </>
    );
}
