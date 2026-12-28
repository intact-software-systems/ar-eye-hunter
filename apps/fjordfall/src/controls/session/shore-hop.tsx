import {
    Heart,
    Waves,
    X
} from 'lucide-react';
import { useEffect, useState } from 'react';

import { FirstFriend } from '../companions/first-friend.tsx';
import { registerActorTap } from '../encounters/register-actor-tap.ts';
import type { PlayerInput } from '../input/player-input.ts';
import type { Display, SessionProps } from '../use-play-session.ts';
import './shore-hop.css';

interface ShoreHopProps extends Pick<SessionProps, 'canvas' | 'scene' | 'studio'> {
    readonly invitation: NonNullable<Display['shore']>;
    readonly input: PlayerInput;
}

export function ShoreHop({ invitation, canvas, scene, studio, input }: ShoreHopProps) {
    const { id, dismiss } = invitation;
    const [friends, showFriends] = useState(false);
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
        <>
            <div className="hud shore-hop">
                <button onClick={hop}>
                    <Waves />Make it hop
                </button>
                <span role="status">{hops ? 'Hop! ' + hops : ''}</span>
                <button aria-label="Make friends" className="make-friends" onClick={() => showFriends(true)}>
                    <Heart />
                    <span>Make friends</span>
                </button>
                <button onClick={dismiss} aria-label="Dismiss hop">
                    <X />
                </button>
            </div>
            {friends && (
                <FirstFriend
                    studio={studio}
                    input={input}
                    id={id}
                    dismiss={dismiss}
                    back={() => showFriends(false)}
                />
            )}
        </>
    );
}
