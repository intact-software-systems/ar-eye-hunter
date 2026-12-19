import { useState } from 'react';

import { isLittleFjordVillage, villagePlank } from '../../games/little-fjord-village.ts';
import { villageCrossing } from '../../play/village-walk.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { validateWorld } from '../../world/world-file.ts';

interface Tools {
    readonly studio: Studio;
    readonly remember: () => GroundPoint | undefined;
    readonly close: () => void;
}

function tryDeck(world: FjordWorld, item: WorldObject) {
    const others = world.objects.filter((object) => object !== item);
    for (const turns of [item.turns, (item.turns + 1) % 4]) {
        for (const scale of [item.scale ?? 1, 1.5, 2]) {
            const deck = { ...item, x: 0, z: 1, turns, scale };
            const next = { ...world, objects: [...others, deck] };
            if (villageCrossing(next).route?.deck === deck && !validateWorld(next).length) {
                return next;
            }
        }
    }
}

export function VillageTools({ studio, remember, close }: Tools) {
    const [notice, message] = useState('');
    const { world, busy, editing, pending } = studio.snapshot();
    if (studio.room || !isLittleFjordVillage(world)) {
        return null;
    }
    function keep(next: FjordWorld | undefined) {
        if (!next) {
            message('Leave both ends clear. Use a solid, flat drawing at least ten blocks long and four wide.');
            return;
        }
        if (busy || editing || pending || !remember()) {
            message('Finish your current edit first.');
            return;
        }
        close();
        studio.mode('Build');
        if (studio.snapshot().world === world && studio.commit(next)) {
            studio.message('Resume play to visit the market. Undo returns your drawing.');
        }
    }
    const crossing = villageCrossing(world);
    return (
        <details>
            <summary>Village</summary>
            <p role="status">{notice || crossing.hint}</p>
            {!crossing.route && (
                <>
                    <button onClick={() => keep(tryDeck(world, { ...villagePlank(world), id: studio.nextId() }))}>
                        Lay a pine plank
                    </button>
                    {world.objects.map((item) => (
                        <button key={item.id} onClick={() => keep(tryDeck(world, item))}>
                            Use as crossing · {item.name}
                        </button>
                    ))}
                </>
            )}
        </details>
    );
}
