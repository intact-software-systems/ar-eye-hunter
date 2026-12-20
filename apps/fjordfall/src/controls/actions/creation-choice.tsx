import { currentMovements } from '../../abilities/movement-power.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';

export interface CreationChoiceProps {
    readonly items: readonly WorldObject[];
    readonly choose: (item: WorldObject) => void;
    readonly close: () => void;
}

export function CreationChoice({ items, choose, close }: CreationChoiceProps) {
    const labels = items.map((item) => item.name + ' · ' + currentMovements(item).join(' and '));
    return (
        <>
            <strong>Which creation?</strong>
            <button onClick={close}>Back</button>
            {items.map((item, index) => {
                // Both pickers pass hits in order from the camera.
                const label = labels[index];
                const first = labels.indexOf(label), last = labels.lastIndexOf(label);
                const depth = first === last
                    ? ''
                    : index === first
                    ? 'Nearest'
                    : index === last
                    ? 'Farthest'
                    : 'Middle';
                return (
                    <button className="creation-option" key={item.id} onClick={() => choose(item)}>
                        {depth && <Thumbnail item={item} fit />}
                        {index + 1}. {label}
                        {depth && ' · ' + depth}
                    </button>
                );
            })}
        </>
    );
}
