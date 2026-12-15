import { useEffect, useRef, useState } from 'react';

import { createSketch } from '../drawing/extrusion.ts';
import { FaceWorkshop } from '../drawing/face-workshop.tsx';
import type { Drawing } from '../layers/drawing-layers.ts';
import { UseCopy } from '../library/library-card.tsx';
import type { LibraryVersion } from '../library/library-version.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import { PipPortrait } from '../terrain/resident-choice.tsx';
import { createObject, type WorldObject } from '../world/fjord-world.ts';
import { createPlacementDraft } from '../world/release-creation.ts';
import type { Studio } from '../world/studio.ts';
import { PipSketch } from './pip-sketch.tsx';
import type { PlayerInput } from './player-input.ts';
import './meet-pip.css';

interface EncounterProps {
    readonly studio: Studio;
    readonly input: PlayerInput;
    readonly place: (version: string) => void;
}

interface Proposal {
    readonly source: WorldObject;
    readonly drawing: Drawing;
}

export function MeetPip(props: EncounterProps) {
    const [open, show] = useState(false);
    return (
        <>
            <button className="pip-prompt" onClick={() => show(true)}>
                <PipPortrait />How did you do that?
            </button>
            {open && <PipVisit {...props} close={() => show(false)} />}
        </>
    );
}

function PipVisit({ studio, input, place, close }: EncounterProps & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [drawing, draw] = useState<Drawing>();
    const [proposal, propose] = useState<Proposal>();
    const [saved, showSaved] = useState<LibraryVersion>();
    const [busy, saving] = useState(false);
    const [issue, report] = useState('');
    const { world, draft, draftSource } = studio.snapshot();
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
    function tryDrawing(sketch: Drawing) {
        propose({ source: createObject({ ...world, sketch }, studio.nextId(), { x: 0, z: 0 }), drawing: sketch });
    }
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
    const editing = !!proposal && !saved;
    return (
        <dialog
            className="swim-workshop pip-visit"
            aria-label="Meet Pip"
            ref={dialog}
            onCancel={(event) => {
                event.preventDefault();
                if (!busy) {
                    close();
                }
            }}
        >
            {saved
                ? (
                    <>
                        <strong>Saved in My creations</strong>
                        <p>Your draft is safe. Place a copy now or find it in My library later.</p>
                        <UseCopy
                            entry={saved}
                            locked={false}
                            draftLabel="Place in this world"
                            actions={{ studio, message: report, close: () => place(saved.id) }}
                        />
                        <button onClick={close}>Back to Pip</button>
                    </>
                )
                : proposal
                ? (
                    <div inert={busy}>
                        <FaceWorkshop
                            studio={studio}
                            source={proposal.source}
                            close={close}
                            back={() => {
                                propose(undefined);
                                report('');
                            }}
                            borrow={keep}
                        />
                    </div>
                )
                : (
                    <>
                        <div className="row">
                            <strong>{drawing ? 'Draw something new' : 'Meet Pip'}</strong>
                            <button onClick={close}>Cancel</button>
                        </div>
                        {drawing ? <PipSketch sketch={drawing} change={draw} next={() => tryDrawing(drawing)} /> : (
                            <>
                                <div className="pip-tip">
                                    <PipPortrait />
                                    <p>
                                        Two eyes and a shy glance. Pip watches a butterfly, then peeks away when you get
                                        close.
                                    </p>
                                </div>
                                <small>Try the eyes on a private copy. Your original stays as it is.</small>
                                <button className="primary" onClick={() => draw(createSketch())}>
                                    Draw something new
                                </button>
                                {draft && draftSource
                                    ? (
                                        <button onClick={() => propose({ source: draft, drawing: draftSource })}>
                                            Try on my drawing
                                        </button>
                                    )
                                    : world.sketch.grid.some(Boolean) && (
                                        <button onClick={() => tryDrawing(world.sketch)}>Try on my drawing</button>
                                    )}
                                {!!world.objects.length && (
                                    <details>
                                        <summary>Try on a creation</summary>
                                        {world.objects.map((source) => (
                                            <button
                                                key={source.id}
                                                onClick={() => propose({ source, drawing: source.sketch })}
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
                )}
            {editing && proposal.source.faceDesign && <small>The new eyes replace the face on this copy only.</small>}
            {busy && <small role="status">Saving draft…</small>}
            {issue && <small role="alert">{issue}</small>}
        </dialog>
    );
}
