import { Move } from 'lucide-react';
import { useState } from 'react';

import type { FaceDesign } from '../../world/fjord-world.ts';
import {
    eyeSettings,
    faceDetails,
    faceStepLimit,
    positionFeature,
    type FacialFeature
} from './face-details.ts';

interface EditorProps {
    readonly design: FaceDesign;
    readonly change: (design: FaceDesign) => void;
}
interface DetailsProps extends EditorProps {
    readonly back: () => void;
}
interface MoveProps extends DetailsProps {
    readonly name: FacialFeature;
}

export function ExpressionDetails({ design, change, back }: DetailsProps) {
    const [moving, move] = useState<FacialFeature>();
    const [eyes, showEyes] = useState(false);
    if (moving) {
        return <MoveFeature name={moving} design={design} change={change} back={() => move(undefined)} />;
    }
    function eyeChoice(name: keyof typeof eyeSettings, label: string) {
        function choose(value: string) {
            change({ ...design, [name]: value });
        }
        return <FeatureChoice name={name} label={label} value={design[name]} choose={choose} />;
    }
    function choice(name: keyof typeof faceDetails, label: string) {
        function choose(selected: string) {
            const { [name]: previous, ...rest } = design;
            change(selected ? { ...rest, [name]: selected } : positionFeature(rest, name, { x: 0, y: 0 }));
        }
        return (
            <div className="row">
                <FeatureChoice name={name} label={label} value={design[name]} choose={choose} />
                <button aria-label={'Move ' + name} disabled={!design[name]} onClick={() => move(name)}>
                    <Move aria-hidden="true" />
                </button>
            </div>
        );
    }
    if (eyes) {
        return (
            <>
                <button onClick={() => showEyes(false)}>Back to details</button>
                <div className="face-details">
                    {eyeChoice('gaze', 'Gaze')}
                    {eyeChoice('eyeDepth', 'Eye depth')}
                    {eyeChoice('highlight', 'Highlight')}
                </div>
                {design.style === 'Pair' && (
                    <div className="row">
                        <button onClick={() => move('leftEye')}>Move left eye</button>
                        <button onClick={() => move('rightEye')}>Move right eye</button>
                    </div>
                )}
            </>
        );
    }
    return (
        <>
            <div className="row">
                <button onClick={back}>Back to eyes</button>
                {design.style !== 'Lid' && <button onClick={() => showEyes(true)}>Eye settings</button>}
            </div>
            <div className="face-details">
                {choice('brows', 'Brows')}
                {choice('nose', 'Nose')}
                {choice('mouth', 'Mouth')}
            </div>
        </>
    );
}

function MoveFeature({ design, change, name, back }: MoveProps) {
    const feature = name === 'leftEye' ? 'left eye' : name === 'rightEye' ? 'right eye' : name;
    const { x, y } = design.positions?.[name] ?? { x: 0, y: 0 };
    function direction(label: string, arrow: string, [dx, dy]: [number, number]) {
        const point = { x: x + dx, y: y + dy };
        const outside = Math.max(Math.abs(point.x), Math.abs(point.y)) > faceStepLimit;
        return (
            <button
                aria-label={'Move ' + label}
                disabled={outside}
                onClick={() => change(positionFeature(design, name, point))}
            >
                {arrow}
            </button>
        );
    }
    return (
        <>
            <small role="status">Move {feature} · {x} across · {y} up</small>
            <div className="row">
                {direction('left', '←', [-1, 0])}
                {direction('up', '↑', [0, 1])}
                {direction('down', '↓', [0, -1])}
                {direction('right', '→', [1, 0])}
            </div>
            <div className="row">
                <button disabled={!x && !y} onClick={() => change(positionFeature(design, name, { x: 0, y: 0 }))}>
                    Reset position
                </button>
                <button onClick={back}>Done moving</button>
            </div>
        </>
    );
}

interface ChoiceProps {
    readonly name: keyof typeof eyeSettings | keyof typeof faceDetails;
    readonly label: string;
    readonly value?: string;
    readonly choose: (value: string) => void;
}

const options = { ...eyeSettings, ...faceDetails };

function FeatureChoice({ name, label, value, choose }: ChoiceProps) {
    const choices = options[name];
    const optional = name in faceDetails;
    return (
        <label>
            {label}
            <select value={value ?? (optional ? '' : choices[0])} onChange={(event) => choose(event.target.value)}>
                {optional && <option value="">None</option>}
                {choices.map((option) => <option key={option}>{option}</option>)}
            </select>
        </label>
    );
}
