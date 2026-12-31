import { originalStarter } from '../../layers/editable-starters.ts';
import type { CompanionMovement } from '../../play/companions/travelling-companion.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../fjord-world.ts';
import { launches, type LaunchKind } from '../release/launch.ts';
import type { PlacementInput } from './use-launch-placement.ts';

function launchHint(kind: LaunchKind | undefined, model: WorldObject, companion: CompanionMovement | undefined) {
    if (companion === 'Swim') {
        return 'Meet your companion near open water. It waits until you reach water.';
    }
    if (companion === 'Ground' && originalStarter(model.sketch.grid) === 'Trout') {
        return 'Meet your trout. Try swimming together. Choose Swim, then Archipelago.';
    }
    if (companion) {
        return 'Meet a copy that follows you between worlds. Your original stays here.';
    }
    if (kind === 'Building') {
        return 'This copy stays in one place. Its animated parts still play.';
    }
    if (kind === 'Vehicle' && model.travelDesign?.gait) {
        return model.travelDesign.gait.kind + ' as a copy of your drawing.';
    }
    return kind ? launches[kind].hint : 'Choose how to enter the world with a copy.';
}

interface LaunchSourceProps extends Pick<PlacementInput, 'model' | 'source' | 'kind' | 'companion'> {
    readonly name: string;
    readonly rename: (name: string) => void;
}

export function LaunchSource({ model, source, kind, companion, name, rename }: LaunchSourceProps) {
    return (
        <div className="launch-source" data-movement={companion}>
            <Thumbnail item={model} fit={!!companion} />
            {companion
                ? (
                    <label>
                        Companion name<input
                            maxLength={48}
                            placeholder={source.name}
                            value={name}
                            onChange={(event) => rename(event.target.value)}
                        />
                    </label>
                )
                : <strong>{source.name}</strong>}
            <small>{launchHint(kind, model, companion)}</small>
        </div>
    );
}
