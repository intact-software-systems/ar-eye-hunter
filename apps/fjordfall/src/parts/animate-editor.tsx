import { useEffect, useMemo, useState } from 'react';
import { PartAbility } from './motion-settings.tsx';
import { PathControls } from './path-controls.tsx';

import type { RuleFocus } from '../rules/rule-editor.tsx';
import { saveAnimation, wholeCreation } from './animation-track.ts';
import { turnPivot } from './assembly/attachment-fit.ts';
import { BorrowMovement } from './borrow-movement.tsx';
import { turnLimit, turnPose } from './follow-turns.ts';
import type { ObjectPart, PartTool } from './part-selection.ts';
import { focusTool } from './selection-draft.ts';
import { RecordingPreview, Timeline } from './timeline.tsx';
import './animate-editor.css';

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

interface MotionFocus extends RuleFocus {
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

function GestureReview({ studio, item, part, tool }: MotionFocus) {
    const save = (next: ObjectPart) => saveAnimation({ studio, item }, next);
    const [speed, pace] = useState(1);
    const paceName = speed === 1 ? 'Normal' : speed === .5 ? 'Slow' : 'Quick';
    const [replace, confirm] = useState(false);
    const sample = tool.gesture?.kind === 'Record' ? tool.gesture.clip : undefined;
    const clip = useMemo(() => sample && { ...sample, speed }, [sample, speed]);
    useEffect(() => confirm(false), [sample]);
    if (tool.gesture?.kind === 'Record') {
        function keep() {
            if (part.clip && !replace) {
                confirm(true);
                return;
            }
            const ability = !part.clip && part.ability === 'Manual' ? 'Automatic' : part.ability;
            if (clip && save({ ...part, clip, ability })) {
                close();
            }
        }
        const close = () => studio.partTool({ ...tool, gesture: undefined, pose: undefined });
        return (
            <>
                <p>
                    {clip
                        ? (clip.duration / speed).toFixed(1) + ' seconds · ' + clip.keys.length +
                            ' keys. Drag again to replace.'
                        : tool.gesture.axis
                        ? 'Drag left or right to turn ' + part.name + '. Tap Replay recording to see it loop.'
                        : 'Drag across the view to move left, right, up or down. Use Front for the closest match.'}
                </p>
                {clip && (
                    <div className="row">
                        <RecordingPreview studio={studio} clip={clip} part={part} />
                        <button
                            aria-label="Recording speed"
                            aria-description={paceName}
                            onClick={() => pace(speed === 1 ? .5 : speed === .5 ? 1.5 : 1)}
                        >
                            {paceName}
                        </button>
                    </div>
                )}
                <div className="row">
                    <button className="primary" disabled={!clip} onClick={keep}>
                        {replace && part.clip ? 'Replace ' + part.clip.name : 'Keep recording'}
                    </button>
                    <button onClick={close}>Discard recording</button>
                </div>
            </>
        );
    }
    if (tool.gesture?.kind === 'Pivot') {
        const hit = tool.gesture.hit;
        return (
            <>
                <p>Tap a block to set the centre of rotation.</p>
                <button
                    disabled={!hit}
                    onClick={() => {
                        if (hit) {
                            save({ ...part, pivot: hit.block });
                            studio.partTool({ ...tool, gesture: undefined });
                        }
                    }}
                >
                    Use pivot
                </button>
                <button onClick={() => studio.partTool({ ...tool, gesture: undefined })}>Cancel</button>
            </>
        );
    }
    return null;
}

function TurnPreview({ studio, item, part, tool }: MotionFocus) {
    const pivot = tool.turnPreview?.pivot;
    function preview(degrees: number) {
        studio.partTool({ ...tool, pose: turnPose(degrees) });
    }
    function close() {
        studio.partTool({ ...tool, pose: undefined, turnPreview: undefined });
    }
    function keep() {
        if (
            pivot !== undefined &&
            saveAnimation({ studio, item }, { ...part, pivot, ability: 'Follow turns', axis: 'y' })
        ) {
            close();
        }
    }
    if (pivot === undefined) {
        return (
            <>
                <small role="alert">Choose one connected piece that touches a fixed block.</small>
                <button onClick={close}>Cancel</button>
            </>
        );
    }
    return (
        <>
            <small>{part.name} trails each turn by up to {turnLimit}° and settles straight in solo play.</small>
            <div className="row">
                <button onClick={() => preview(-turnLimit)}>Preview left</button>
                <button onClick={() => preview(0)}>Straight</button>
                <button onClick={() => preview(turnLimit)}>Preview right</button>
            </div>
            <div className="row">
                <button onClick={close}>Cancel</button>
                <button className="primary" onClick={keep}>Keep turn</button>
            </div>
        </>
    );
}
