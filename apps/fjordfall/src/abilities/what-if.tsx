import { X } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { RuleFocus } from '../rules/rule-editor.tsx';
import { SwimPreview } from '../swimming/swim-preview.tsx';
import { AbilityIcon } from './ability-icon.tsx';
import { MotionPreview } from './motion-preview.tsx';
import type { TravelControl } from './travel/travel-design.ts';
import {
    keepVariation,
    paddleVariation,
    travelVariation,
    variationDrawing
} from './variation.ts';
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
                    {choice === 'Fly' ? 'Preview a flying copy' : 'Preview a driving copy'}
                </button>
                <button aria-label="Hide copy suggestion" onClick={() => dismiss(true)}>
                    <X />
                </button>
            </div>
            {open && <Experiment studio={studio} item={item} choice={choice} close={() => show(false)} />}
        </>
    );
}

interface ExperimentProps extends RuleFocus {
    readonly choice: TravelControl;
    readonly close: () => void;
}
function Experiment(props: ExperimentProps) {
    const { studio, choice, close } = props;
    const { dialog, world, swimming, choose, copy, travel, paused, pause, issue, name, rename, keep } = useExperiment(
        props
    );
    return (
        <dialog ref={dialog} className="ability-demo experiment" aria-label="Copy preview" onCancel={close}>
            <div className="row">
                <button onClick={close}>Back to abilities</button>
                <strong>Private preview</strong>
            </div>
            <div className="row">
                <button
                    aria-pressed={!swimming}
                    onClick={() => choose(false)}
                >
                    {choice}
                </button>
                <button
                    aria-pressed={!!swimming}
                    onClick={() => choose(true)}
                >
                    Paddle
                </button>
                {swimming?.trial && <span>{copy?.parts ? 'Two paddles' : 'Body wave'}</span>}
            </div>
            {!swimming
                ? <MotionPreview studio={studio} item={travel.item} choice={choice} />
                : swimming.trial && (
                    <>
                        <div className="swim-window">
                            <SwimPreview
                                world={swimming.trial.world}
                                quality={studio.graphics.choice}
                                placement={false}
                                paused={paused}
                            />
                        </div>
                        <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
                    </>
                )}
            {issue ? <small role="alert">{issue}</small> : (
                <>
                    <label>
                        Copy name<input value={name} maxLength={48} onChange={(event) => rename(event.target.value)} />
                    </label>
                    <small>
                        Adds a copy to {world.name}{' '}
                        with the visible drawing and new movement. The original keeps its parts and rules.
                    </small>
                    <button
                        className="primary"
                        onClick={keep}
                        disabled={!name.trim() || studio.snapshot().status !== 'Saved'}
                    >
                        Keep both
                    </button>
                </>
            )}
        </dialog>
    );
}

function useExperiment({ studio, item, choice, close }: ExperimentProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const sheet = dialog.current!;
        sheet.showModal();
        return () => sheet.close();
    }, []);
    const [world] = useState(() => studio.snapshot().world);
    const [drawing] = useState(() => variationDrawing(item));
    const [travel] = useState(() => travelVariation(studio, drawing, choice));
    const [swimming, swim] = useState<ReturnType<typeof paddleVariation>>();
    const [paused, pause] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [name, rename] = useState(travel.item.name);
    const [error, report] = useState('');
    const copy = swimming ? swimming.trial?.fish : travel.item;
    const issue = error || (swimming ?? travel).issue;
    function keep() {
        if (!copy || studio.room || world !== studio.snapshot().world || studio.selection !== item) {
            report('The drawing changed. Reopen the experiment.');
            return;
        }
        if (!studio.commit(keepVariation({ world, source: item, copy, name, nextId: studio.nextId }))) {
            report(studio.snapshot().notice || 'Could not keep this copy.');
            return;
        }
        studio.select(copy.id);
        close();
    }
    function choose(paddle: boolean) {
        report('');
        swim(paddle ? paddleVariation(studio, drawing) : undefined);
    }
    return { dialog, world, swimming, choose, copy, travel, paused, pause, issue, name, rename, keep };
}
