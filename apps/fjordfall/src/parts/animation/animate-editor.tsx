import {
    useEffect,
    useMemo,
    useState
} from 'react';

import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { turnPivot } from '../assembly/attachment-pivot.ts';
import type { ObjectPart, PartTool } from '../part-selection.ts';
import { PathControls } from '../path-controls.tsx';
import { focusTool } from '../selection-draft.ts';
import { saveAnimation, wholeCreation } from './animation-track.ts';
import { BorrowMovement } from './borrow-movement.tsx';
import { PartAbility } from './motion-settings.tsx';
import { Timeline } from './timeline.tsx';

import './animate-editor.css';
import { GestureReview, TurnPreview } from './gesture-review.tsx';

export function AnimateEditor({ studio, item }: RuleFocus) {
    const [target, select] = useState('');
    const part = useMemo(
        () => item.parts?.find((entry) => target ? entry.id === target : entry.whole) ?? wholeCreation(item),
        [item, target]
    );
    const playing = studio.snapshot().mode === 'Play';
    useEffect(() => {
        if (playing) {
            return;
        }
        studio.partTool({ ...focusTool(item.id, part), shape: 'Orbit', animating: true });
        return () => studio.partTool();
    }, [studio, item.id, part, playing]);
    if (playing) {
        return null;
    }
    const tool = studio.snapshot().partTool;
    if (tool?.gesture?.kind === 'Path') {
        return <PathControls studio={studio} item={item} tool={tool} />;
    }
    if (tool?.gesture) {
        return <GestureReview studio={studio} item={item} part={part} tool={tool} />;
    }
    return (
        <>
            <label>
                Animate target<select
                    value={part.whole ? '' : part.id}
                    onChange={(event) => select(event.target.value)}
                >
                    <option value="">Whole creation</option>
                    {item.parts?.filter((track) => !track.whole).map((track) => (
                        <option key={track.id} value={track.id}>{track.name}</option>
                    ))}
                </select>
            </label>
            {tool && <MotionControls key={part.id} studio={studio} item={item} part={part} tool={tool} />}
        </>
    );
}

export interface MotionFocus extends RuleFocus {
    readonly part: ObjectPart;
    readonly tool: PartTool;
}

function MotionControls({ studio, item, part, tool }: MotionFocus) {
    const [borrowing, borrow] = useState(false);
    const save = (next: ObjectPart) => saveAnimation({ studio, item }, next);
    if (part.hidden || part.locked) {
        return <p>Show and unlock this part in Parts to animate it.</p>;
    }
    const canBorrow = !studio.room && !part.clip?.transport && part.ability !== 'Follow turns';
    if (canBorrow && borrowing) {
        return <BorrowMovement studio={studio} item={item} part={part} close={() => borrow(false)} />;
    }
    const canFollow = !studio.room && !part.whole && !part.clip && part.ability === 'Manual';
    if (canFollow && tool.turnPreview && tool.part === part.id) {
        return <TurnPreview studio={studio} item={item} part={part} tool={tool} />;
    }
    function begin(gesture: PartTool['gesture']) {
        studio.partTool({ ...tool, pose: undefined, gesture });
    }
    return (
        <>
            {part.whole && (studio.snapshot().mode === 'Build'
                ? (
                    <button
                        onClick={() =>
                            studio.partTool({
                                ...tool,
                                pose: undefined,
                                gesture: {
                                    kind: 'Path',
                                    points: item.abilities?.route ?? [],
                                    nearby: !!item.abilities?.moveNearby
                                }
                            })}
                    >
                        Draw path
                    </button>
                )
                : <small>Place your creation to draw a path.</small>)}
            <small>Choose a motion or use Parts to select a tail, wing or wheel.</small>

            {canBorrow && <button onClick={() => borrow(true)}>Borrow movement</button>}
            {canFollow && (
                <button
                    onClick={() =>
                        studio.partTool({
                            ...tool,
                            pose: undefined,
                            turnPreview: { pivot: turnPivot(item, part) }
                        })}
                >
                    Follow turns
                </button>
            )}
            {part.ability !== 'Follow turns' && (
                <button onClick={() => begin({ kind: 'Record' })}>Record movement</button>
            )}
            {!part.whole && part.ability !== 'Follow turns' && (
                <button onClick={() => begin({ kind: 'Record', axis: part.axis })}>Teach a joint</button>
            )}
            {part.clip && <PartAbility part={part} save={save} animate />}
            {(part.clip || !part.whole) && <button onClick={() => begin({ kind: 'Pivot' })}>Pick pivot</button>}
            <Timeline key={part.id} studio={studio} part={part} save={save} />
        </>
    );
}
