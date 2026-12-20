import { useState } from 'react';

import { RepeatSwimmer } from '../../swimming/repeat-swimmer.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { PhotoMode } from '../album/photo-mode.tsx';
import type { PlayControls } from '../play-session.tsx';

function ShoreTravel({ session, swimmer }: { session: PlayControls['session']; swimmer: WorldObject; }) {
    const { input, watch } = session;
    const [ashore, choose] = useState(false);
    const design = swimmer.travelDesign;
    if (!design?.gait && !design?.wings && !design?.wheels) {
        return null;
    }
    const motion = design.gait?.kind ?? (design.wheels ? 'Drive' : 'Fly');
    function switchTravel() {
        if (!input.view || input.view === 'Fly' || input.view.id !== swimmer.id) {
            return;
        }
        watch({ ...input.view, ashore: !ashore });
        choose(!ashore);
    }
    return <button onClick={switchTravel}>{ashore ? 'Swim again' : motion + ' ashore'}</button>;
}

export function SwimActions(
    { props, session, mode, swimmer, watch, edit }: PlayControls & { readonly edit: (id: string) => void; }
) {
    const { studio } = props;
    const { input, hud, feed, restart } = session;
    return (
        swimmer && mode !== 'Fly' && (
            <div className="hud swim-actions">
                {mode !== 'Follow' && <button onClick={() => watch('Follow')}>Follow fish</button>}
                {mode === 'Follow' && (
                    <button
                        disabled={hud.feeding || hud.jumping}
                        onClick={() => feed(swimmer.id)}
                    >
                        {hud.jumping ? 'Landing…' : 'Feed fish'}
                    </button>
                )}
                {mode === 'Follow' && !props.demo && (
                    <PhotoMode canvas={props.canvas} scene={props.scene} from={input} />
                )}
                {mode !== 'Become' && <button onClick={() => watch('Become')}>Become fish</button>}
                {mode === 'Become' && !props.demo && <ShoreTravel session={session} swimmer={swimmer} />}
                {mode && <button onClick={() => watch()}>Return to shore</button>}
                {!mode && !props.demo && studio.canUndoSwimmer(swimmer.id) && (
                    <button
                        onClick={() => {
                            if (studio.canUndoSwimmer(swimmer.id)) {
                                studio.mode('Build');
                                studio.history(false);
                            }
                        }}
                    >
                        Undo swim
                    </button>
                )}
                {!mode && !props.demo && (
                    <RepeatSwimmer input={input} studio={studio} item={swimmer} restart={restart} />
                )}
                {!mode && !props.demo && (
                    <button
                        onClick={() => edit(swimmer.id)}
                    >
                        Edit fish
                    </button>
                )}
            </div>
        )
    );
}
