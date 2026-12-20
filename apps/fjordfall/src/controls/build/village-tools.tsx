import { useMemo, useState } from 'react';

import { isLittleFjordVillage, villagePlank } from '../../games/little-fjord-village.ts';
import { packBasket, spreadBlanket } from '../../games/picnic.ts';
import { openForBusiness } from '../../games/village-business.ts';
import { villageUses } from '../../library/village/village-part.ts';
import { assignUse, seatFits } from '../../play/village-use.ts';
import { villageCrossing } from '../../play/village-walk.ts';
import { useResidentChoice } from '../../terrain/resident-choice.tsx';
import { replaceObject } from '../../world/fjord-world.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { validateWorld } from '../../world/world-file.ts';
import { MarketVisit } from './market-visit.tsx';

interface Tools {
    readonly ready: boolean;
    readonly studio: Studio;
    readonly remember: () => GroundPoint | undefined;
    readonly close: () => void;
}

function tryDeck(world: FjordWorld, item: WorldObject) {
    const others = world.objects.filter((object) => object !== item);
    for (const turns of [item.turns, (item.turns + 1) % 4]) {
        for (const scale of [item.scale ?? 1, 1.5, 2]) {
            const deck = { ...assignUse(item, 'Crossing'), x: 0, z: 1, turns, scale };
            const next = { ...world, objects: [...others, deck] };
            if (villageCrossing(next).route?.deck === deck && !validateWorld(next).length) {
                return next;
            }
        }
    }
}

export function VillageTools({ studio, remember, close, ready }: Tools) {
    const [notice, message] = useState('');

    const { world, busy, editing, pending } = studio.snapshot();
    const crossing = useMemo(() => isLittleFjordVillage(world) ? villageCrossing(world) : undefined, [world]);
    if (studio.room || !crossing) {
        return null;
    }
    function keep(next: FjordWorld | undefined) {
        if (!next) {
            message('Leave both ends clear. Use a solid, flat drawing at least ten blocks long and four wide.');
            return;
        }
        const problem = validateWorld(next)[0];
        if (problem) {
            message(problem);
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

    return (
        <details>
            <summary>Village</summary>
            <VillageResidents id={world.id} />
            <p role="status">{notice || crossing.hint}</p>
            <Picnic world={world} keep={keep} ready={ready} />
            <MarketVisit world={world} ready={ready} keep={keep} />
            {crossing.route && !world.objects.some((item) => item.id === 'port-lever') && (
                <button
                    onClick={() => {
                        const next = openForBusiness(world);
                        if (next) {
                            keep(next);
                        }
                        else {
                            message('Clear the workshop road and check the harbour light.');
                        }
                    }}
                >
                    Add café, cart and harbour switch
                </button>
            )}
            {!crossing.route && (
                <>
                    <button onClick={() => keep(tryDeck(world, { ...villagePlank(world), id: studio.nextId() }))}>
                        Lay a pine plank
                    </button>
                </>
            )}
            <VillageJobs world={world} keep={keep} message={message} />
        </details>
    );
}

function Picnic(
    { world, keep, ready }: {
        readonly world: FjordWorld;
        readonly keep: (next: FjordWorld) => void;
        readonly ready: boolean;
    }
) {
    const residents = useResidentChoice();
    if (!residents.visible || world.objects.some((item) => item.id === 'picnic-blanket')) {
        return null;
    }
    const packed = world.objects.some((item) => item.id === 'picnic-basket');
    if (ready) {
        return <button onClick={() => keep(spreadBlanket(world))}>Keep the picnic at the market</button>;
    }
    if (packed) {
        return (
            <p>
                Carry the basket by the workshop or lift it with a machine. Set it down within two metres of the market,
                then open Village.
            </p>
        );
    }
    return <button onClick={() => keep(packBasket(world))}>Pack a picnic basket</button>;
}

function VillageResidents({ id }: { readonly id: string; }) {
    const residents = useResidentChoice();
    if (residents.visible) {
        return null;
    }
    return <button disabled={residents.busy} onClick={() => residents.setWorld(id, true)}>Show residents</button>;
}

interface Jobs {
    readonly world: FjordWorld;
    readonly keep: (next: FjordWorld | undefined) => void;
    readonly message: (text: string) => void;
}
function VillageJobs({ world, keep, message }: Jobs) {
    const [choice, choose] = useState('');
    const selected = world.objects.find((item) => item.id === choice);
    function changeJob(item: WorldObject, role: typeof villageUses[number]) {
        if (role === 'Light' && item.abilities?.enabled.includes('Light up')) {
            message('This drawing already lights up. Its own light stays when you change jobs.');
            return;
        }
        if (role === 'Shelter' && item.height) {
            message('Start with a drawing on the ground to raise a shelter.');
            return;
        }
        const next = assignUse(item, role);
        if (role === 'Seat' && !seatFits(next, .45)) {
            message('Give Pip a level seat at least five blocks wide and deep.');
            return;
        }
        keep(role === 'Crossing' ? tryDeck(world, item) : replaceObject(world, next));
    }
    return (
        <>
            <select
                aria-label="Village drawing"
                value={choice}
                onChange={(event) => {
                    choose(event.target.value);
                    message('');
                }}
            >
                <option value="">Give a drawing a job…</option>
                {world.objects.map((item) => (
                    <option key={item.id} value={item.id}>{item.name} · {item.villageUse ?? 'Auto'}</option>
                ))}
            </select>
            {selected && (
                <>
                    <span>
                        {seatFits(selected, 1.2)
                            ? 'Room for a giant'
                            : seatFits(selected, .45)
                            ? 'Room for Pip'
                            : 'Needs a wider seat'}
                    </span>
                    {villageUses.map((role) => (
                        <button
                            key={role}
                            disabled={selected.villageUse === role}
                            onClick={() => changeJob(selected, role)}
                        >
                            {role === 'None'
                                ? 'Remove job'
                                : role === 'Shelter'
                                ? 'Raise as shelter'
                                : 'Use as ' + role.toLowerCase()}
                        </button>
                    ))}
                </>
            )}
        </>
    );
}
