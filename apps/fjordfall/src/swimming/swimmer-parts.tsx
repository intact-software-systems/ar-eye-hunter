import { useMemo } from 'react';

import { suggestSwimmer, type SwimmerDesign } from '../drawing/swimmer-design.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { FinButton } from './fin-editor.tsx';

interface Props {
    readonly openFin: () => void;
    readonly item: WorldObject;
    readonly design?: SwimmerDesign;
    readonly change: (design?: SwimmerDesign) => void;
}
export function SwimmerParts({ item, design, change, openFin }: Props) {
    const suggestion = useMemo(() => suggestSwimmer(item), [item]);
    const finButton = <FinButton item={item} open={openFin} disabled={false} />;
    if (item.parts || item.camera) {
        return (
            <div className="fin-tray">
                {finButton}
                <small>Your existing parts and camera settings stay in place.</small>
            </div>
        );
    }
    if (!design) {
        return (
            <div className="fin-tray">
                {finButton}
                <button
                    onClick={() =>
                        change({
                            flip: false,
                            rounded: false,
                            tail: !!suggestion,
                            fin: !!suggestion?.fin.length,
                            eye: suggestion?.eye !== undefined
                        })}
                >
                    {suggestion ? 'Try suggested parts' : 'Shape the copy'}
                </button>
            </div>
        );
    }
    return <PartOptions item={item} suggestion={suggestion} design={design} openFin={openFin} change={change} />;
}

interface PartOptionsProps extends Props {
    readonly design: SwimmerDesign;
    readonly suggestion: ReturnType<typeof suggestSwimmer>;
}

function PartOptions({ item, design, change, openFin, suggestion }: PartOptionsProps) {
    const material = suggestion?.material;
    const fresh = !item.sketch.faceInks && !item.sketch.faceFinishes && !Object.keys(item.sketch.overrides).length;
    const locked = !!item.faceDesign || !!item.swimDesign?.fin;
    const reshaped = design.flip || design.rounded;
    const option = (key: keyof SwimmerDesign, label: string) => {
        return (
            <label>
                <input
                    type="checkbox"
                    disabled={locked && (key === 'rounded' || key === 'flip')}
                    checked={!!design[key]}
                    onChange={(event) => change({ ...design, [key]: event.target.checked })}
                />
                {label}
            </label>
        );
    };
    const facesLeft = (suggestion?.head === 'Left') !== design.flip;
    return (
        <fieldset className="swimmer-parts">
            <legend>{suggestion ? facesLeft ? 'Head on the left' : 'Head on the right' : 'Whole shape'}</legend>
            <div className="row">
                {suggestion && option('tail', 'Tail')}
                {!!suggestion?.fin.length && option('fin', 'Dorsal fin')}
                {suggestion?.eye !== undefined && option('eye', 'Eye')}
                {fresh && item.sketch.depth >= 3 && option('rounded', 'Round edges')}
                {option('flip', 'Flip copy')}
                {material &&
                    option(
                        'useMaterial',
                        { Wood: 'Wood · lighter', Metal: 'Metal · heavier', Glass: 'Glass · standard weight' }[material]
                    )}
            </div>
            <small>
                {item.faceDesign
                    ? 'Remove the face before changing the shape.'
                    : locked
                    ? 'Remove the fin to change the shape.'
                    : 'Flip mirrors the copy. Your drawing stays the same.'}
            </small>
            <div className="fin-tray">
                <FinButton item={item} open={openFin} disabled={reshaped} />
                <button onClick={() => change()}>Use whole shape</button>
            </div>
            {reshaped && <small>Turn off rounding and flipping to add a fin.</small>}
        </fieldset>
    );
}
