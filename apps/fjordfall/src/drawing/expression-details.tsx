import { Move } from 'lucide-react';
import { useState } from 'react';

import type { FaceDesign } from '../world/fjord-world.ts';
import { faceDetails, faceStepLimit, positionFeature } from './face-details.ts';

interface EditorProps {
    readonly design: FaceDesign;
    readonly change: (design: FaceDesign) => void;
}
interface DetailsProps extends EditorProps {
    readonly back: () => void;
}
interface MoveProps extends DetailsProps {
    readonly name: keyof typeof faceDetails;
}

export function ExpressionDetails({ design, change, back }: DetailsProps) {
    const [moving, move] = useState<keyof typeof faceDetails>();
    if (moving) {
        return <MoveFeature name={moving} design={design} change={change} back={() => move(undefined)} />;
    }
    function choice(name: keyof typeof faceDetails, label: string) {
        const choices = faceDetails[name];
        function choose(value: string) {
            const { [name]: previous, ...rest } = design;
            const selected = choices.find((option) => option === value);
            change(selected ? { ...rest, [name]: selected } : positionFeature(rest, name, { x: 0, y: 0 }));
        }
        return (
            <div className="row">
                <label>
                    {label}
                    <select value={design[name] ?? ''} onChange={(event) => choose(event.target.value)}>
                        <option value="">None</option>
                        {choices.map((option) => <option key={option}>{option}</option>)}
                    </select>
                </label>
                <button aria-label={'Move ' + name} disabled={!design[name]} onClick={() => move(name)}>
                    <Move aria-hidden="true" />
                </button>
            </div>
        );
    }
    return (
        <>
            <button onClick={back}>Back to eyes</button>
            <div className="face-details">
                {choice('brows', 'Brows')}
                {choice('nose', 'Nose')}
                {choice('mouth', 'Mouth')}
            </div>
        </>
    );
}

function MoveFeature({ design, change, name, back }: MoveProps) {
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
            <small role="status">Move {name} · {x} across · {y} up</small>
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
