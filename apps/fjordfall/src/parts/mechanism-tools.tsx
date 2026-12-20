import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { Axis } from './animation/animation.ts';
import { mechanismClip } from './mechanism-clip.ts';
import type { ObjectPart } from './part-selection.ts';

interface MechanismToolsProps {
    readonly part: ObjectPart;
    readonly save: (next: ObjectPart) => boolean;
}

export function MechanismTools({ part, save }: MechanismToolsProps) {
    const choices = useRef<HTMLDivElement>(null);
    const [kind, choose] = useState<'Hinge' | 'Motor'>();
    const [axis, turn] = useState<Axis>(part.axis);
    const [amount, setAmount] = useState(30);
    const [backwards, reverse] = useState(false);
    useLayoutEffect(() => {
        if (kind) {
            choices.current?.scrollIntoView({ block: 'start' });
        }
    }, [kind]);
    if (part.hidden || part.locked) {
        return null;
    }
    function begin(kind: 'Hinge' | 'Motor') {
        turn(part.axis);
        setAmount(kind === 'Motor' ? 30 : 90);
        reverse(false);
        choose(kind);
    }
    function fit() {
        if (!kind) {
            return;
        }
        const clip = kind === 'Hinge'
            ? mechanismClip({ kind, axis, degrees: amount, backwards })
            : mechanismClip({ kind, axis, rpm: amount, backwards });
        if (save({ ...part, axis, ability: 'Manual', clip })) {
            choose(undefined);
        }
    }
    return (
        <>
            <div className="mechanism-tools" ref={choices}>
                <button aria-pressed={kind === 'Hinge'} onClick={() => begin('Hinge')}>Hinge</button>
                <button aria-pressed={kind === 'Motor'} onClick={() => begin('Motor')}>Motor</button>
            </div>
            {kind && (
                <fieldset>
                    <legend>{kind} · {part.name}</legend>
                    <AxisPicker axis={axis} turn={turn} />

                    <Setting kind={kind} value={amount} change={setAmount} />
                    <button aria-pressed={backwards} onClick={() => reverse(!backwards)}>Reverse direction</button>
                    <small>
                        {part.clip && 'Replaces this clip. '}Starts off. Use Animate → Pick pivot to move the joint. Add
                        a switch in Advanced rules or choose a start in Animate.
                    </small>
                    <div className="mechanism-tools">
                        <button onClick={() => choose(undefined)}>Cancel</button>
                        <button className="primary" onClick={fit}>
                            {kind === 'Motor' ? 'Fit motor' : 'Fit hinge'}
                        </button>
                    </div>
                </fieldset>
            )}
        </>
    );
}

function AxisPicker({ axis, turn }: { readonly axis: Axis; readonly turn: (value: Axis) => void; }) {
    return (
        <label>
            Turn around<select
                value={axis}
                onChange={(event) => {
                    const value = event.target.value;
                    if (value === 'x' || value === 'y' || value === 'z') {
                        turn(value);
                    }
                }}
            >
                <option value="x">X · across</option>
                <option value="y">Y · upright</option>
                <option value="z">Z · front</option>
            </select>
        </label>
    );
}
interface SettingProps {
    readonly kind: 'Hinge' | 'Motor';
    readonly value: number;
    readonly change: (value: number) => void;
}
function Setting({ kind, value, change }: SettingProps) {
    const title = kind === 'Hinge' ? 'Opening angle' : 'Revolutions per minute';
    const options = kind === 'Hinge' ? [30, 45, 60, 90, 120, 180] : [10, 15, 30, 60, 120];
    const unit = kind === 'Hinge' ? '°' : '';

    return (
        <label>
            {title}
            <select value={value} onChange={(event) => change(Number(event.target.value))}>
                {options.map((n) => <option key={n} value={n}>{n}{unit}</option>)}
            </select>
        </label>
    );
}
