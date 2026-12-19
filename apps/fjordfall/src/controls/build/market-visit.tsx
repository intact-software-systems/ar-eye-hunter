import { useState } from 'react';
import { extrude } from '../../library/village/village-drawing.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { createObject, deleteObject, type FjordWorld } from '../../world/fjord-world.ts';

interface MarketVisitProps {
    readonly world: FjordWorld;
    readonly ready: boolean;
    readonly keep: (world: FjordWorld) => void;
}

export function MarketVisit({ world, ready, keep }: MarketVisitProps) {
    const [side, place] = useState(0);
    const stalls = world.objects.filter((item) => item.id === 'market-apples' || item.id === 'market-fish');
    if (stalls.length) {
        return (
            <>
                <span>Remove {stalls.map((stall) => stall.name).join(' and ')} and their links?</span>
                <button onClick={() => keep(stalls.reduce((project, item) => deleteObject(project, item.id), world))}>
                    Undo market
                </button>
            </>
        );
    }
    if (!ready) {
        return null;
    }
    if (!side) {
        return <button onClick={() => place(1)}>Preview market</button>;
    }
    const apples = {
        ...createObject(world, 'market-apples', { x: -2.4 * side, z: -3 }),
        name: 'Apple stall',
        sketch: extrude([
            '  22222222  ',
            '221122112211',
            ' 5        5 ',
            ' 5 3  3 3 5 ',
            ' 522 222225 ',
            '555555555555',
            '577557755775'
        ], 7)
    };
    const fish = {
        ...createObject(world, 'market-fish', { x: 2.4 * side, z: -3 }),
        name: 'Fish stall',
        sketch: extrude([
            '  44444444  ',
            '441144114411',
            ' 5        5 ',
            ' 5 4  444 5 ',
            ' 5  4444445 ',
            '555555555555',
            '511551155115'
        ], 7)
    };
    return (
        <>
            <div className="row">
                {(side === 1 ? [apples, fish] : [fish, apples]).map((item) => (
                    <div key={item.id} className="village-stall">
                        <Thumbnail item={item} fit />
                        {item.name}
                    </div>
                ))}
            </div>
            <button onClick={() => place(-side)}>Swap stalls</button>
            <button onClick={() => keep({ ...world, objects: [...world.objects, apples, fish] })}>Keep stalls</button>
            <button onClick={() => place(0)}>Decline</button>
        </>
    );
}
