import { useContext } from 'react';

import { abilityLabel } from '../../abilities/ability.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../fjord-world.ts';
import type { Studio } from '../studio.ts';
import { toggleMember } from './group-tools.tsx';
import { MachineTrace } from './machine-connections.tsx';
import type { ObjectIntent } from './object-panel.tsx';

function buildCards(objects: readonly WorldObject[], list: ObjectIntent) {
    const cards = objects.map((object) => {
        if (list === 'My creations') {
            return { object, label: undefined, working: false };
        }
        if (list === 'Bring to life') {
            const label = object.abilities?.enabled.map(abilityLabel).join(' · ') || object.behavior?.kind;
            return { object, label, working: !!label };
        }
        const clip = object.parts?.find((part) => part.clip)?.clip;
        const count = object.rules.length;
        const rules = count ? count + (count === 1 ? ' rule' : ' rules') : undefined;
        const label = list === 'Machines' ? clip?.name ?? object.cargo ?? rules : rules ?? object.cargo;
        const working = list === 'Machines' ? !!clip : count > 0;
        return { object, label, working };
    });
    if (list !== 'My creations') {
        cards.sort((a, b) => Number(b.working) - Number(a.working) || Number(!!b.label) - Number(!!a.label));
    }
    return cards;
}

export function ObjectList({ studio, list }: { readonly studio: Studio; readonly list: ObjectIntent; }) {
    const { selected, world, multi } = studio.snapshot();
    const trace = useContext(MachineTrace);
    function select(object: WorldObject) {
        if (multi) {
            studio.multi(toggleMember(multi, object.id));
        }
        else if (trace && object.id === selected) {
            trace.marker(object);
        }
        else {
            studio.select(object.id);
        }
    }
    return (
        <>
            <div className={list === 'My creations' ? 'objects' : 'objects build-cards'}>
                {buildCards(world.objects, list).map(({ object, label }) => (
                    <button
                        key={object.id}
                        value={object.id}
                        aria-label={object.name}
                        aria-description={label}
                        aria-pressed={multi ? multi.includes(object.id) : selected === object.id}
                        onClick={() => select(object)}
                    >
                        <Thumbnail item={object} />
                        <span>
                            {object.name}
                            {label && <small>{label}</small>}
                        </span>
                    </button>
                ))}
            </div>
            {!multi && !studio.selection && !world.objects.length && <p>Draw a shape or add a landmark.</p>}
        </>
    );
}
