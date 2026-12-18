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
    const current = part.clip?.transport;
    if (!draft) {
        return (
            <div className="mechanism-tools">
                <button
                    onClick={() =>
                        edit(
                            current?.kind === 'Gripper'
                                ? current
                                : { kind: 'Gripper', axis: 'x', distance: 60, rise: 20 }
                        )}
                >
                    Crane &amp; gripper
                </button>
                <button
                    onClick={() =>
                        edit(current?.kind === 'Conveyor' ? current : { kind: 'Conveyor', axis: 'x', distance: 10 })}
                >
                    Conveyor belt
                </button>
            </div>
        );
    }
    return (
        <fieldset>
            <legend>{draft.kind === 'Gripper' ? 'Crane' : 'Conveyor'} · {part.name}</legend>
            <TravelScale draft={draft} />
            <Settings draft={draft} edit={edit} />
            <small>
                {part.clip && 'Replaces this clip. '}
                {draft.kind === 'Gripper'
                    ? 'Snap a Lift and carry drawing on top, against the side or under a whole gripper.'
                    : 'Snap a Push on contact or Lift and carry drawing on top.'}{' '}
                Starts off. Add a switch or choose Automatically in Animate for a fixed base.{' '}
                {draft.kind === 'Gripper' &&
                    'For a mobile crane keep From a rule. Add Drive to grip alongside or Fly to hover over cargo within lift range.'}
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
                    {draft.kind === 'Gripper' ? 'Fit gripper' : 'Fit belt'}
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
                {draft.kind === 'Gripper' ? 'Reach in blocks' : 'Blocks per second'}
                <select
                    value={Math.abs(draft.distance)}
                    onChange={(event) =>
                        edit({ ...draft, distance: Math.sign(draft.distance) * Number(event.target.value) })}
                >
                    {(draft.kind === 'Gripper' ? [10, 20, 30, 40, 60] : [5, 10, 20]).map((n) => (
                        <option key={n}>{n}</option>
                    ))}
                </select>
            </label>
            {draft.kind === 'Gripper' && (
                <label>
                    Lift in blocks<select
                        value={draft.rise}
                        onChange={(event) => edit({ ...draft, rise: Number(event.target.value) })}
                    >
                        {[10, 20, 40, 60].map((n) => <option key={n}>{n}</option>)}
                    </select>
                </label>
            )}
            <button aria-pressed={draft.distance < 0} onClick={() => edit({ ...draft, distance: -draft.distance })}>
                Reverse travel
            </button>
        </>
    );
}

function TravelScale({ draft }: { readonly draft: Transport; }) {
    const distance = Math.abs(draft.distance);
    const reverse = draft.distance < 0;
    const direction = draft.axis === 'x' ? reverse ? 'left' : 'right' : reverse ? 'back' : 'forward';
    const travel = distance + ' blocks ' + direction;
    const crane = draft.kind === 'Gripper';
    const label = crane ? draft.rise + ' blocks up, ' + travel : travel + ' in one second';
    const origin = reverse ? 66 : 6;
    const end = origin + draft.distance;
    const y = crane ? 66 - draft.rise : 8;
    return (
        <div role="img" aria-label={label} className="transport-scale">
            <svg viewBox={crane ? '0 0 72 72' : '0 0 72 16'} aria-hidden>
                {Array.from(
                    { length: 7 },
                    (_, i) => <path key={i} d={`M${6 + 10 * i} ${y - 3}v6`} stroke="currentColor" />
                )}
                <path
                    d={`M${origin} ${crane ? 66 : y}V${y}H${end}m${reverse ? 3 : -3} -3L${end} ${y}l${
                        reverse ? 3 : -3
                    } 3`}
                    stroke="var(--mint)"
                    fill="none"
                    strokeWidth={1.6}
                />
                <circle cx={origin} cy={crane ? 66 : y} r={2.6} fill="#ffd063" />
            </svg>
            <small>{label}</small>
        </div>
    );
}
