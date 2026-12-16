import { useState } from 'react';

import type { ObjectPart } from '../part-selection.ts';
import { transportClip, type Transport } from './transport-clip.ts';

interface TransportProps {
    readonly part: ObjectPart;
    readonly save: (part: ObjectPart) => boolean;
}

export function TransportTools({ part, save }: TransportProps) {
    const [draft, edit] = useState<Transport>();
    if (part.hidden || part.locked) {
        return null;
    }
    if (!draft) {
        return (
            <button
                onClick={() => edit(part.clip?.transport ?? { kind: 'Gripper', axis: 'x', distance: 60, rise: 20 })}
            >
                Crane &amp; gripper
            </button>
        );
    }
    return (
        <fieldset>
            <legend>Crane · {part.name}</legend>
            <Settings draft={draft} edit={edit} />
            <small>
                {part.clip && 'Replaces this clip. '}Snap a Lift and carry drawing on top, against the side or under a
                whole gripper. Keep the base still. Starts off. Add a switch or choose Automatic in Animate.
            </small>
            <div className="mechanism-tools">
                <button onClick={() => edit(undefined)}>Cancel</button>
                <button
                    className="primary"
                    onClick={() => {
                        if (save({ ...part, clip: transportClip(draft), ability: 'Manual' })) {
                            edit(undefined);
                        }
                    }}
                >
                    Fit gripper
                </button>
            </div>
        </fieldset>
    );
}

function Settings({ draft, edit }: { readonly draft: Transport; readonly edit: (next: Transport) => void; }) {
    return (
        <>
            <label>
                Travel axis<select
                    value={draft.axis}
                    onChange={(event) => edit({ ...draft, axis: event.target.value === 'z' ? 'z' : 'x' })}
                >
                    <option value="x">X · across</option>
                    <option value="z">Z · front</option>
                </select>
            </label>
            <label>
                Reach in blocks<select
                    value={Math.abs(draft.distance)}
                    onChange={(event) =>
                        edit({ ...draft, distance: Math.sign(draft.distance) * Number(event.target.value) })}
                >
                    {[10, 20, 30, 40, 60].map((n) => <option key={n}>{n}</option>)}
                </select>
            </label>
            <label>
                Lift in blocks<select
                    value={draft.rise}
                    onChange={(event) => edit({ ...draft, rise: Number(event.target.value) })}
                >
                    {[10, 20, 40, 60].map((n) => <option key={n}>{n}</option>)}
                </select>
            </label>
            <button aria-pressed={draft.distance < 0} onClick={() => edit({ ...draft, distance: -draft.distance })}>
                Reverse travel
            </button>
        </>
    );
}
