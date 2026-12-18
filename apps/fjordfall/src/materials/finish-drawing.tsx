import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useShapePreview, type ShapeDialogProps } from '../controls/profiles/use-shape-preview.ts';
import { ModelPreview } from '../controls/trick-stage.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { withDrawingStyle } from './finish-area.ts';
import { effectTargets } from './surface-editor.tsx';
import './finish-drawing.css';

const finishes = {
    Soft: 'Plush',
    Wild: 'Feathers',
    Wooden: 'Carved wood',
    Magical: 'Magical',
    Mechanical: 'Plates',
    Fur: 'Fur',
    Scales: 'Scales',
    Plain: undefined
} as const;
export function FinishDrawing({ studio, item }: RuleFocus) {
    const [original, show] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => show(item)}>Try finishes</button>
            {original && <FinishDialog studio={studio} item={original} close={() => show(undefined)} />}
        </>
    );
}

function FinishDialog(props: ShapeDialogProps) {
    const { item, studio, close } = props;
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => dialog.current?.showModal(), []);
    const { apply, source, notice } = useShapePreview(props, 'Try finishes');
    const [choice, pick] = useState<keyof typeof finishes>();
    const [angle, turn] = useState(0);
    const targets = useMemo(() => effectTargets(item, source).filter((t) => t.count && !t.protectedBy), [item, source]);
    const preview = useMemo(
        () => choice ? targets.reduce((model, { ink }) => withDrawingStyle(model, ink, finishes[choice]), item) : item,
        [choice, item, targets]
    );
    return (
        <dialog ref={dialog} className="finish-drawing" aria-label="Try finishes" onCancel={close}>
            <div>
                <button onClick={close}>Cancel</button>
                <button onClick={() => turn(angle + Math.PI / 2)}>Turn around</button>
                <button className="primary" disabled={item === preview} onClick={() => apply(preview)}>
                    Keep finish
                </button>
            </div>
            <section>
                <ModelPreview
                    drawing={preview}
                    label="My finish"
                    level={studio.graphics.level}
                    paused
                    yaw={angle}
                    light="Day"
                />
            </section>
            {notice && <span role="alert">{notice}</span>}
            {!targets.length && <span role="status">Unlock a painted colour to try a finish.</span>}
            <div>
                <button aria-pressed={!choice} onClick={() => pick(undefined)}>Original</button>
                {Object.keys(finishes).map((name) => (
                    <button
                        key={name}
                        disabled={!targets.length}
                        aria-pressed={choice === name}
                        onClick={() => pick(name as keyof typeof finishes)}
                    >
                        {name}
                    </button>
                ))}
            </div>
        </dialog>
    );
}
