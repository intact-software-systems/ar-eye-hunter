import { jsonEquals } from '@shared/repository/state-utils.ts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { saveAnimation } from '../parts/animation-track.ts';
import { sampleAnimation } from '../parts/animation.ts';
import { motionLimit, motionPreview, motions, type QuickMotion } from '../swimming/motion-picker.tsx';
import { SwimPreview } from '../swimming/swim-preview.tsx';
import type { Studio } from '../world/studio.ts';
import { canTryRoundBody, previewRoundBody } from '../world/studio/outline-preview.ts';
import './wake-drawing.css';

interface WakeDrawingProps {
    readonly studio: Studio;
    readonly close: () => void;
}

function useWakeShape(studio: Studio) {
    const [base] = useState(() => studio.snapshot());
    const [{ original, soft, rounded }] = useState(() => {
        const { block, model } = studio.previewCreation();
        const draft = studio.draftMatchesDrawing ? base.draft : undefined;
        const selected = draft ?? model;
        if (
            model !== block && (!draft || jsonEquals(draft.sketch, model.sketch)) &&
            (!draft || canTryRoundBody(draft, base.world.sketch))
        ) {
            return { original: { ...selected, sketch: block.sketch }, soft: selected, rounded: true };
        }
        const soft = previewRoundBody(selected, base.world.sketch)?.model;
        return { original: selected, soft, rounded: false };
    });
    const [round, setRound] = useState(rounded);
    return { base, model: round && soft ? soft : original, soft, round, setRound };
}

function useWakePreview(studio: Studio) {
    const { base, model, soft, round, setRound } = useWakeShape(studio);
    const [motion, choose] = useState<QuickMotion>('Bob');
    const [repeat, replay] = useState(0);
    const [still, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const quick = useMemo(() => motionPreview(model, motion), [model, motion, repeat]);
    const clip = useMemo(() => {
        const original = quick.motion.clip;
        if (!still) {
            return original;
        }
        const pose = sampleAnimation(original, repeat % 2 ? .87 : .37);
        return { ...original, keys: [{ ...pose, time: 0 }] };
    }, [quick, still, repeat]);

    const { world, draft, editing, mode } = studio.snapshot();
    const limit = motionLimit(model);
    const blocked = mode !== 'Draw' || studio.room || world !== base.world || draft !== base.draft
        ? 'Your drawing changed. Open Wake up again.'
        : editing || draft && !studio.draftMatchesDrawing
        ? 'Open Make 3D to check your existing draft first.'
        : limit.previous
        ? 'You already have a movement. Change it in Create.'
        : limit.blocked;
    function keep() {
        if (blocked) {
            return;
        }
        studio.create();
        const item = studio.selection;
        if (!item || studio.snapshot().mode !== 'Create') {
            return;
        }
        if (studio.snapshot().outline) {
            studio.outline('cancel');
        }
        saveAnimation({ studio, item }, quick.motion, model.sketch);
    }

    return {
        motion,
        choose,
        still,
        pause,
        again: () => replay(repeat + 1),
        blocked,
        keep,
        clip,
        world: quick.world,
        soft,
        round,
        setRound
    };
}

export function WakeDrawing({ studio, close }: WakeDrawingProps) {
    const panel = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => panel.current?.showModal(), []);
    const preview = useWakePreview(studio);
    return (
        <dialog className="wake-drawing" aria-label="Wake up" ref={panel} onClose={close}>
            <div className="swim-window">
                <SwimPreview
                    world={preview.world}
                    clip={preview.clip}
                    paused={preview.still}
                    quality={studio.graphics.choice}
                    placement={false}
                />
            </div>
            <div className="wake-controls">
                <strong>{preview.still ? 'Still pose' : 'Movement preview'}</strong>
                <div role="group" aria-label="Movement">
                    {motions.map(({ name }) => (
                        <button
                            key={name}
                            aria-pressed={preview.motion === name}
                            onClick={() => preview.choose(name)}
                        >
                            {name}
                        </button>
                    ))}
                </div>
                <div>
                    {preview.soft && (
                        <button
                            aria-pressed={preview.round}
                            onClick={() => preview.setRound(!preview.round)}
                        >
                            Round body
                        </button>
                    )}
                    <button onClick={preview.again}>Again</button>
                    <button onClick={() => preview.pause(!preview.still)}>
                        {preview.still ? 'Play preview' : 'Pause preview'}
                    </button>
                </div>
                <small role="status">{preview.blocked || 'Keep opens Create. Your drawing stays here.'}</small>
                <div>
                    <button onClick={close}>Back to drawing</button>
                    <button disabled={!!preview.blocked} className="primary" onClick={preview.keep}>
                        Keep movement
                    </button>
                </div>
            </div>
        </dialog>
    );
}
