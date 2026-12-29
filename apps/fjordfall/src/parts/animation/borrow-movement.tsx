import { useState } from 'react';

import { useAvailableDrawings } from '../../library/available-drawings.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { ObjectPart } from '../part-selection.ts';
import { saveAnimation } from './animation-track.ts';
import { displayPose, RecordingPreview } from './timeline.tsx';

interface BorrowProps extends RuleFocus {
    readonly part: ObjectPart;
    readonly close: () => void;
}

export function BorrowMovement(props: BorrowProps) {
    const { studio, item, part, close } = props;
    const { library, options, index, choose } = useBorrowOptions(props);
    const selected = options?.[index];
    const missing = selected?.source.parts?.filter((joint) =>
        !joint.whole && !joint.hidden && (joint.clip || joint.ability === 'Follow turns') &&
        !item.parts?.some((target) => !target.whole && !target.hidden && target.name === joint.name)
    );
    function copy() {
        if (!selected) {
            return;
        }
        const ability = !part.clip && part.ability === 'Manual' ? 'Automatic' : part.ability;
        if (saveAnimation({ studio, item }, { ...part, ability, clip: structuredClone(selected.clip) })) {
            close();
        }
    }
    return (
        <>
            {library?.notice && <small role="alert">{library.notice}</small>}
            {!options ? <small>Finding movements…</small> : !selected
                ? <small>Save a movement on another {part.whole ? 'whole creation' : 'part'} first.</small>
                : (
                    <>
                        <label>
                            Movement from
                            <select
                                value={index}
                                onChange={(event) => {
                                    displayPose(studio, part);
                                    choose(Number(event.target.value));
                                }}
                            >
                                {options.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
                            </select>
                        </label>
                        <small>Only the motion goes onto {part.name}. Your drawing keeps its own parts.</small>
                        {missing?.map((joint) => <small key={joint.id}>No matching joint for {joint.name}.</small>)}
                        <RecordingPreview studio={studio} part={part} clip={selected.clip} />
                        <button className="primary" onClick={copy}>
                            {part.clip ? 'Replace movement' : 'Copy movement'}
                        </button>
                    </>
                )}
            <button
                onClick={() => {
                    displayPose(studio, part);
                    close();
                }}
            >
                Cancel borrowing
            </button>
        </>
    );
}

function useBorrowOptions({ studio, item, part }: BorrowProps) {
    const library = useAvailableDrawings(studio);
    const [index, choose] = useState(0);
    const options = library?.choices.flatMap(({ item: source, label }) => {
        if (item === source || studio.snapshot().editing === source) {
            return [];
        }
        return (source.parts ?? []).flatMap((track) => {
            if (!track.clip || track.clip.transport || track.hidden || !!track.whole !== !!part.whole) {
                return [];
            }
            return [{ label: label + ' · ' + track.name + ' · ' + track.clip.name, source, clip: track.clip }];
        });
    });
    return { library, options, index, choose };
}
