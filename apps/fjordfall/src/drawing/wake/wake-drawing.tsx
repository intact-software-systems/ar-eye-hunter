import { jsonEquals } from '@shared/repository/state-utils.ts';

import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { saveAnimation } from '../../parts/animation/animation-track.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { motionLimit, motions } from '../../swimming/motion-picker.tsx';
import { SwimPreview } from '../../swimming/swim-preview.tsx';
import type { Studio } from '../../world/studio.ts';
import { canTryRoundBody, previewRoundBody } from '../../world/studio/outline-preview.ts';
import { useWakeMotion } from './use-wake-motion.ts';
import { WakeArrival } from './wake-arrival.tsx';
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
    const playback = useWakeMotion(model);
    const { world, draft, editing, mode } = studio.snapshot();
    const limit = motionLimit(model);
    const blocked = mode !== 'Draw' || studio.room || world !== base.world || draft !== base.draft
        ? 'Your drawing changed. Open Move & play again.'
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
        saveAnimation({ studio, item }, playback.track, model.sketch);
    }

    return {
        ...playback,
        blocked,
        keep,
        soft,
        round,
        setRound
    };
}

export function WakeDrawing({ studio, close }: WakeDrawingProps) {
    const panel = useRef<HTMLDialogElement>(null);
    const [paper, showPaper] = useState(true);
    useLayoutEffect(() => {
        panel.current?.showModal();
        // Paint the drawing and live controls before creating a second WebGL context.
        let next = requestAnimationFrame(() => {
            next = requestAnimationFrame(() => showPaper(false));
        });
        return () => cancelAnimationFrame(next);
    }, []);
    const preview = useWakePreview(studio);
    const [step, setStep] = useState<'preview' | 'choose' | 'return'>('preview');
    function back() {
        setStep('return');
    }
    return (
        <dialog
            className="wake-drawing"
            aria-label="Move & play"
            ref={panel}
            onClose={close}
            onCancel={(event) => {
                if (event.target !== event.currentTarget) {
                    return;
                }
                if (studio.savingPlacement) {
                    event.preventDefault();
                }
                else if (step === 'choose') {
                    event.preventDefault();
                    back();
                }
            }}
            onKeyDown={(event) => {
                if (event.target instanceof Element && event.target.closest('dialog') !== event.currentTarget) {
                    return;
                }
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault();
                    event.stopPropagation();
                    preview.invite({ side: event.key === 'ArrowLeft' ? -1 : 1 });
                }
            }}
        >
            <WakeWindow preview={preview} studio={studio} paper={paper} />
            {step === 'choose'
                ? (
                    <WakeArrival
                        studio={studio}
                        preview={preview.world.objects[0]}
                        pose={() => preview.wake(0).pose}
                        close={close}
                        back={back}
                    />
                )
                : (
                    <WakeControls
                        preview={preview}
                        close={close}
                        returning={step === 'return'}
                        arrive={() => setStep('choose')}
                    />
                )}
        </dialog>
    );
}

interface WakeWindowProps {
    readonly preview: ReturnType<typeof useWakePreview>;
    readonly studio: Studio;
    readonly paper: boolean;
}
function WakeWindow({ preview, studio, paper }: WakeWindowProps) {
    return (
        <div className="swim-window">
            {paper
                ? (
                    <div className="wake-paper">
                        <Thumbnail item={preview.world.objects[0]} fit />
                    </div>
                )
                : (
                    <SwimPreview
                        world={preview.world}
                        clip={preview.clip}
                        wake={preview.wake}
                        paused={preview.still}
                        quality={studio.graphics.choice}
                        placement={false}
                    />
                )}
            <button className="wake-side left" aria-label="Turn left" onClick={() => preview.invite({ side: -1 })}>
                <span>‹</span>
            </button>
            <button className="wake-side right" aria-label="Turn right" onClick={() => preview.invite({ side: 1 })}>
                <span>›</span>
            </button>
        </div>
    );
}
interface WakeControlsProps {
    readonly returning: boolean;
    readonly preview: ReturnType<typeof useWakePreview>;
    readonly close: () => void;
    readonly arrive: () => void;
}
function WakeControls({ preview, close, arrive, returning }: WakeControlsProps) {
    const facing = preview.reply?.side === 1 ? 'Facing right' : 'Facing left';
    return (
        <div className="wake-controls">
            <strong aria-live="polite">
                {preview.still ? preview.reply ? facing : 'Still pose' : 'Movement preview'}
                <span>· Tap either side</span>
            </strong>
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
            <small role="status">{preview.blocked || 'Keep movement opens 3D. Your drawing stays here.'}</small>
            <div>
                <button onClick={close}>Back to drawing</button>
                <button disabled={!!preview.blocked} onClick={preview.keep}>
                    Keep movement
                </button>
                <button autoFocus={returning} disabled={!!preview.blocked} className="primary" onClick={arrive}>
                    Choose how to play
                </button>
            </div>
        </div>
    );
}
