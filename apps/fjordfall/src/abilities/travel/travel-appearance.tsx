import type { WorldObject } from '../../world/fjord-world.ts';
import { PartColours } from '../part-colours.tsx';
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
    readonly trailer?: boolean;
    readonly editGround?: boolean;
    readonly name: TravelControl | Gait;
    readonly item: WorldObject;
    readonly change: (item: WorldObject) => void;
}

export function TravelAppearance({ name, item, change, editGround, trailer }: TravelAppearanceProps) {
    const gait = item.travelDesign?.gait;
    if (name !== 'Fly' && name !== 'Drive') {
        return gait && (
            <PartColours
                label="Leg colour"
                current={gait.tint}
                choose={(tint) => change(withGait(item, { kind: name, tint }))}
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
                            onClick={() => change(withGait(item, { kind }))}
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
                            choose={(tint) => change(withGait(item, { kind: gait.kind, tint }))}
                        />
                        <button onClick={() => change(withoutGait(item))}>Remove legs</button>
                    </>
                )}
                {part && <TravelPartFields pair={pair} item={item} change={change} />}
            </>
        );
    }
    return <TravelPartFields trailer={trailer} pair={pair} item={item} change={change} />;
}
function TravelPartFields(
    { pair, item, change, trailer }: Omit<TravelAppearanceProps, 'name'> & { readonly pair: keyof typeof travelParts; }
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
            {trailer && <TrailerControls item={item} change={change} />}
            <button onClick={() => change(withTravelPart(item, pair, undefined))}>Remove {pair}</button>
        </>
    );
}

function TrailerControls({ item, change }: Pick<TravelAppearanceProps, 'item' | 'change'>) {
    const wheels = item.travelDesign?.wheels;
    if (!wheels) {
        return null;
    }
    const { springs, ...bare } = wheels;
    function attach(springs?: 'Firm' | 'Soft') {
        const part = springs ? { ...bare, springs } : bare;
        change(withTravelPart(item, 'wheels', part));
    }
    if (!springs) {
        return <button onClick={() => attach('Firm')}>Attach trailer</button>;
    }
    return (
        <>
            <div className="row">
                {(['Firm', 'Soft'] as const).map((setting) => (
                    <button
                        key={setting}
                        aria-pressed={springs === setting}
                        onClick={() => attach(setting)}
                    >
                        {setting} springs
                    </button>
                ))}
            </div>
            <button onClick={() => attach()}>Detach trailer</button>
        </>
    );
}
