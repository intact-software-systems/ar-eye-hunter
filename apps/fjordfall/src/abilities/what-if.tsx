import { X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import type { RuleFocus } from '../rules/rule-editor.tsx';
import { AbilityIcon } from './ability-icon.tsx';
import { MotionPreview } from './motion-preview.tsx';
import { travelPairs, withTravelPart, type TravelControl } from './travel-design.ts';
import { travelParts } from './travel-parts.ts';
import './what-if.css';

export function WhatIf({ studio, item }: RuleFocus) {
    const [dismissed, dismiss] = useState(false);
    const [open, show] = useState(false);
    const { world, mode } = studio.snapshot();
    if (dismissed || studio.room || world.game || mode !== 'Build') {
        return null;
    }
    const choice = item.abilities?.enabled.includes('Fly') ? 'Drive' : 'Fly';
    return (
        <>
            <div className="row experiment">
                <button
                    onClick={(event) => {
                        event.currentTarget.focus();
                        show(true);
                    }}
                >
                    <AbilityIcon name={choice} />
                    {choice === 'Fly' ? 'What if it flew?' : 'What if it drove?'}
                </button>
                <button aria-label="Dismiss experiment" onClick={() => dismiss(true)}>
                    <X />
                </button>
            </div>
            {open && <Experiment studio={studio} item={item} choice={choice} close={() => show(false)} />}
        </>
    );
}

function Experiment(
    { studio, item, choice, close }: RuleFocus & { readonly choice: TravelControl; readonly close: () => void; }
) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const sheet = dialog.current!;
        sheet.showModal();
        return () => sheet.close();
    }, []);
    const [copy] = useState(() => {
        const { travelDesign, ...drawing } = item;
        const pair = travelPairs[choice];
        return withTravelPart(drawing, pair, travelParts[pair]);
    });
    return (
        <dialog ref={dialog} className="ability-demo experiment" aria-label="What if" onCancel={close}>
            <strong>{item.name} · Private preview</strong>
            <MotionPreview studio={studio} item={copy} choice={choice} />
            <button onClick={close}>Back to my drawing</button>
        </dialog>
    );
}
