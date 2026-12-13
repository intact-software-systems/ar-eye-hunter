import { Fish } from 'lucide-react';
import { useMemo } from 'react';
import { suggestSwimmer } from '../drawing/swimmer-design.ts';
import type { WorldObject } from '../world/fjord-world.ts';
export function SwimRecipe({ item, choose }: { readonly item: WorldObject; readonly choose: () => void; }) {
    const suggestion = useMemo(() => suggestSwimmer(item), [item]);
    return (
        <>
            <span>
                {suggestion ? 'That tail looks ready to swim.' : `Give ${item.name} a way to move.`}
            </span>
            <button className="primary" onClick={choose}>
                <Fish />Swim
            </button>
        </>
    );
}
