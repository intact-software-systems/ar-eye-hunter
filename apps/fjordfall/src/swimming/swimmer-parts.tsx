import { useMemo } from 'react';
import { suggestSwimmer, type SwimmerDesign } from '../drawing/swimmer-design.ts';
import type { WorldObject } from '../world/fjord-world.ts';

interface Props {
    readonly item: WorldObject;
    readonly design?: SwimmerDesign;
    readonly change: (design?: SwimmerDesign) => void;
}
export function SwimmerParts({ item, design, change }: Props) {
    const suggestion = useMemo(() => suggestSwimmer(item), [item]);
    const material = suggestion?.material;
    const fresh = !item.sketch.faceInks && !Object.keys(item.sketch.overrides).length;
    if (item.parts || item.camera) {
        return <small>Your existing parts and camera settings stay in place.</small>;
    }
    if (!design) {
        return (
            <button
                onClick={() =>
                    change({
                        flip: suggestion?.head === 'Right',
                        rounded: false,
                        tail: !!suggestion,
                        fin: !!suggestion?.fin.length,
                        eye: suggestion?.eye !== undefined
                    })}
            >
                {suggestion ? 'Try suggested parts' : 'Shape the copy'}
            </button>
        );
    }
    function option(key: keyof SwimmerDesign, label: string) {
        if (!design) {
            return;
        }
        return (
            <label>
                <input
                    type="checkbox"
                    checked={!!design[key]}
                    onChange={(event) => change({ ...design, [key]: event.target.checked })}
                />
                {label}
            </label>
        );
    }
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
            <small>Only the released copy changes. Swimmers move left in the preview.</small>
            <button onClick={() => change()}>Use whole shape</button>
        </fieldset>
    );
}
