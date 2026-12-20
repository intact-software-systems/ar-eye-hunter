import { currentMovements } from '../../abilities/movement-power.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export interface CreationChoiceProps {
    readonly items: readonly WorldObject[];
    readonly choose: (item: WorldObject) => void;
    readonly close: () => void;
}

export function CreationChoice({ items, choose, close }: CreationChoiceProps) {
    return (
        <>
            <strong>Which creation?</strong>
            <button onClick={close}>Back</button>
            {items.map((item, index) => (
                <button className="creation-option" key={item.id} onClick={() => choose(item)}>
                    {index + 1}. {item.name} · {currentMovements(item).join(' and ')}
                </button>
            ))}
        </>
    );
}
