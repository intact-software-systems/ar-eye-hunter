import type { WorldObject } from '../world/fjord-world.ts';
import { PartColours } from './part-colours.tsx';
import {
    gaits,
    travelPairs,
    withGait,
    withoutGait,
    withTravelPart,
    type Gait,
    type TravelControl
} from './travel-design.ts';
import { isTravelPart, travelParts } from './travel-parts.ts';

interface TravelAppearanceProps {
    readonly editGround?: boolean;
    readonly name: TravelControl | Gait;
    readonly item: WorldObject;
    readonly change: (item: WorldObject) => void;
}

export function TravelAppearance({ name, item, change, editGround }: TravelAppearanceProps) {
    const gait = item.travelDesign?.gait;
    if (name !== 'Fly' && name !== 'Drive') {
        return gait && (
            <PartColours
                label="Leg colour"
                current={gait.tint}
                choose={(tint) => change(withGait(item, name, tint))}
            />
        );
    }
    const pair = travelPairs[name];
    const part = item.travelDesign?.[pair];
    if (name === 'Drive' && editGround) {
        return (
            <>
                <div className="row" role="group" aria-label="Ground movement">
                    <button
                        aria-pressed={!!part}
                        onClick={() => change(withTravelPart(item, 'wheels', part ?? travelParts.wheels))}
                    >
                        Wheels
                    </button>
                    {gaits.map((kind) => (
                        <button
                            key={kind}
                            aria-pressed={gait?.kind === kind}
                            onClick={() => change(withGait(item, kind, gait?.tint ?? 0xff514a))}
                        >
                            {kind}
                        </button>
                    ))}
                </div>
                {gait && (
                    <>
                        <PartColours
                            label="Leg colour"
                            current={gait.tint}
                            choose={(tint) => change(withGait(item, gait.kind, tint))}
                        />
                        <button onClick={() => change(withoutGait(item))}>Remove legs</button>
                    </>
                )}
                {part && <TravelPartFields pair={pair} item={item} change={change} />}
            </>
        );
    }
    return <TravelPartFields pair={pair} item={item} change={change} />;
}
function TravelPartFields(
    { pair, item, change }: Omit<TravelAppearanceProps, 'name'> & { readonly pair: keyof typeof travelParts; }
) {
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
