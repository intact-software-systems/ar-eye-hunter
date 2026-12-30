import { useState } from 'react';

import { creativeSpot } from '../../play/creative-spot.ts';
import type { Waypoint } from '../../play/exploration-map.ts';
import { signalPick } from '../../world/build/trace-signal.tsx';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { PinControls, usePins } from '../settings/pin-controls.tsx';

interface IdeasProps {
    readonly studio: Studio;
    readonly input: PlayerInput;
    readonly spot: GroundPoint;
    readonly close: (action: string) => void;
    readonly library: () => void;
}

export function IdeasHere({ studio, input, spot, close, library }: IdeasProps) {
    const { world } = studio.snapshot();
    const state = usePins(world);
    const [pin, select] = useState<Waypoint>();
    const idea = creativeSpot(world, spot);
    function guide(place: Waypoint) {
        input.navigation.target = place;
        close('');
    }
    return (
        <>
            {idea && (
                <>
                    <strong>{idea.idea}</strong>
                    <span>{idea.tip}</span>
                    <button className="primary" onClick={() => close('idea')}>Draw here</button>
                    <button onClick={library}>Use a drawing</button>
                    {idea.idea === 'Crossing' && (
                        <button
                            onClick={() =>
                                guide({
                                    name: 'Crossing',
                                    x: 0,
                                    z: (input.navigation.snapshot(world)?.here.z ?? spot.z) < -14 ? -4 : -24
                                })}
                        >
                            Try crossing
                        </button>
                    )}
                    {idea.idea === 'Delivery' && (
                        <button
                            onClick={() => {
                                close('');
                                studio.mode('Build');
                                studio.select(idea.cargo.id);
                                studio.pickTarget(signalPick);
                            }}
                        >
                            Trace signal
                        </button>
                    )}
                </>
            )}
            {!idea && <span>Try a clear patch ahead or mark your idea for later.</span>}
            <PinControls state={state} here={spot} selected={pin ?? { ...spot, name: 'My idea' }} choose={select} />
            {state.pins.map((place) => <button key={place.pin} onClick={() => guide(place)}>{place.name}</button>)}
        </>
    );
}
