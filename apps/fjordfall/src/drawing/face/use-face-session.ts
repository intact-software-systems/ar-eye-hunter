import { useMemo, useState } from 'react';

import { pipEyes } from '../../scene/face/face-expression.ts';
import type { FaceDesign, WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { newFace, suggestFace } from './suggest-face.ts';

export interface FaceProps {
    readonly studio: Studio;
    readonly source: WorldObject;
}

export interface SessionProps extends FaceProps {
    readonly close: () => void;
    readonly borrow?: (item: WorldObject) => void;
    readonly back?: () => void;
}

export function useFaceSession({ studio, source, close, borrow }: SessionProps) {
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
