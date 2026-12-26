import { useEffect, useRef, useState } from 'react';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { createObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { readPapers, type Paper } from '../../world/studio/fresh-paper.ts';
import './resume-paper.css';

export function ResumePaper({ studio }: { readonly studio: Studio; }) {
    const { world } = studio.snapshot();
    const [saved, show] = useState<Paper[]>([]);
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        let current = true;
        void readPapers(world).then((papers) => {
            if (current) {
                show(papers);
            }
        }, () => {
            if (current) {
                studio.message('Could not read earlier drawings. Check storage.');
            }
        });
        return () => {
            current = false;
        };
    }, [studio, world.id]);
    if (!saved.length) {
        return null;
    }
    return (
        <>
            <button aria-label="Resume drawing" className="paper-resume" onClick={() => dialog.current?.showModal()}>
                Resume
            </button>
            <dialog ref={dialog} aria-label="Saved drawings" className="saved-paper">
                <div className="row">
                    <strong>Drawings in {world.name}</strong>
                    <button onClick={() => dialog.current?.close()}>Back</button>
                </div>
                {saved.map(({ slot, sketch, id }, index) => {
                    const item = slot.pending ?? slot.draft ?? createObject({ ...world, sketch }, id, { x: 0, z: 0 });
                    return (
                        <button
                            key={id}
                            aria-label={'Resume ' + (index + 1)}
                            onClick={() => {
                                dialog.current?.close();
                                void studio.freshPaper(saved[index]);
                            }}
                        >
                            <Thumbnail item={item} />
                            {index + 1} · {slot.pending ? 'Position' : slot.draft ? 'Shape' : 'Drawing'}
                        </button>
                    );
                })}
            </dialog>
        </>
    );
}
