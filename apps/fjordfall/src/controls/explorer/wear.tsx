import { useState } from 'react';

import type { Studio } from '../../world/studio.ts';
import { DrawingSource, useDrawingSource } from './drawing-source.tsx';
import type { Explorer } from './explorer.ts';
import { fitDrawing, wearSlots, type Wearable, type WearSlot } from './wearable.ts';

interface Props {
    readonly studio: Studio;
    readonly design: Explorer;
    readonly change: (value: Explorer) => void;
    readonly turn: (yaw: number) => void;
}

export function Wear({ studio, design, change, turn }: Props) {
    const { source, item, notice, report } = useDrawingSource(studio);
    const [slot, choose] = useState<WearSlot>('Badge');
    function fit(remove: boolean) {
        const art = !remove && item ? fitDrawing(item) : undefined;
        if (!remove && !art) {
            report('Show a painted part before wearing this drawing.');
            return;
        }
        const wear = changeClothing(design, slot, art);
        report('');
        const back = slot === 'Backpack' || slot === 'Cape';
        turn(back || slot === 'Wings' ? Math.PI - .25 : -.22);
        change({ ...design, wear });
    }
    return (
        <>
            <strong>Wear a drawing</strong>
            <div className="explorer-choices wear-items">
                <DrawingSource {...source} />
                <label className="full">
                    Wear as<select value={slot} onChange={(event) => choose(event.target.value as WearSlot)}>
                        {wearSlots.map((name) => (
                            <option key={name} value={name}>{name}{design.wear?.[name] ? ' ✓' : ''}</option>
                        ))}
                    </select>
                </label>
                <button disabled={!item} onClick={() => fit(false)}>Try on</button>
                <button disabled={!design.wear?.[slot]} onClick={() => fit(true)}>Remove</button>
                <small className="full" aria-live="polite">
                    {notice || (slot === 'Cape' && design.wear?.Backpack
                        ? 'Replaces your backpack.'
                        : slot === 'Backpack' && design.wear?.Cape
                        ? 'Replaces your cape.'
                        : 'Uses a small copy. Your drawing stays as it is.')}
                </small>
            </div>
        </>
    );
}

function changeClothing(design: Explorer, slot: WearSlot, art?: Wearable) {
    const wear = { ...design.wear };
    if (!art) {
        delete wear[slot];
        return wear;
    }
    if (slot === 'Backpack') {
        delete wear.Cape;
    }
    if (slot === 'Cape') {
        delete wear.Backpack;
    }
    wear[slot] = art;
    return wear;
}
