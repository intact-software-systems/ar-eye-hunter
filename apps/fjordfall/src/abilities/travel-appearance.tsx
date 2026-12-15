import type { WorldObject } from '../world/fjord-world.ts';
import { PartColours } from './part-colours.tsx';
import {
    travelPairs,
    withTravelPart,
    type TravelControl
} from './travel-design.ts';
import { isTravelPart, travelParts } from './travel-parts.ts';

interface TravelAppearanceProps {
    readonly name: TravelControl;
    readonly item: WorldObject;
    readonly change: (item: WorldObject) => void;
}

export function TravelAppearance({ name, item, change }: TravelAppearanceProps) {
    const pair = travelPairs[name];
    const part = item.travelDesign?.[pair];
    if (!part) {
        return <button onClick={() => change(withTravelPart(item, pair, travelParts[pair]))}>Add {pair}</button>;
    }
    const label = pair === 'wings' ? 'Wings' : 'Wheels';
    return (
        <>
            {!isTravelPart(pair, part) && <small>{label} unavailable. Keep the marker or remove the {pair}.</small>}
            <PartColours
                label={label + ' colour'}
                current={part.tint}
                choose={(tint) => change(withTravelPart(item, pair, { ...part, tint }))}
            />
            <button onClick={() => change(withTravelPart(item, pair, undefined))}>Remove {pair}</button>
        </>
    );
}
