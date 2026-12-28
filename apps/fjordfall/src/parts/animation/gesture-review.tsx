import {
    useEffect,
    useMemo,
    useState
} from 'react';

import { turnLimit, turnPose } from '../follow-turns.ts';
import type { ObjectPart } from '../part-selection.ts';
import type { MotionFocus } from './animate-editor.tsx';
import { saveAnimation } from './animation-track.ts';
import { RecordingPreview } from './timeline.tsx';

export function GestureReview({ studio, item, part, tool }: MotionFocus) {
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
    return <PivotReview studio={studio} item={item} part={part} tool={tool} />;
}
function PivotReview({ studio, item, part, tool }: MotionFocus) {
    if (tool.gesture?.kind === 'Pivot') {
        const hit = tool.gesture.hit;
        return (
            <>
                <p>Tap a block to set the centre of rotation.</p>
                <button
                    disabled={!hit}
                    onClick={() => {
                        if (hit) {
                            saveAnimation({ studio, item }, { ...part, pivot: hit.block });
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

export function TurnPreview({ studio, item, part, tool }: MotionFocus) {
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
