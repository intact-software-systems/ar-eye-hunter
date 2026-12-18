import { Waves, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { registerActorTap } from '../encounters/register-actor-tap.ts';
import type { Display, SessionProps } from '../use-play-session.ts';
import './shore-hop.css';

interface ShoreHopProps extends Pick<SessionProps, 'canvas' | 'scene'> {
    readonly invitation: NonNullable<Display['shore']>;
}

export function ShoreHop({ invitation, canvas, scene }: ShoreHopProps) {
    const { id, dismiss } = invitation;
    const [hops, count] = useState(0);
    function hop() {
        count((previous) => previous + 1);
    }
    useEffect(() =>
        registerActorTap(canvas, (point) => {
            if (scene.hitsCompanion(point, id)) {
                hop();
            }
        }), [canvas, scene, id]);
    useEffect(() => {
        if (hops) {
            return scene.greetCompanion(id, 'Bounce');
        }
    }, [scene, id, hops]);
    return (
        <div className="hud shore-hop">
            <button onClick={hop}>
                <Waves />Make it hop
            </button>
            <span role="status">{hops ? 'Hop! ' + hops : ''}</span>
            <button onClick={dismiss} aria-label="Dismiss hop">
                <X />
            </button>
        </div>
    );
}
