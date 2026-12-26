import { Camera } from 'lucide-react';

import { RepeatSwimmer } from '../../swimming/repeat-swimmer.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { PhotoMode } from '../album/photo-mode.tsx';
import type { PlayControls } from '../play-session.tsx';

function ShoreTravel({ session, swimmer }: { session: PlayControls['session']; swimmer: WorldObject; }) {
    const { input, watch } = session;
    const view = input.view;
    if (!view || view === 'Fly' || view.id !== swimmer.id) {
        return null;
    }
    const design = swimmer.travelDesign;
    if (!design?.gait && !design?.wings && !design?.wheels) {
        return null;
    }
    const motion = design.gait?.kind ?? (design.wheels ? 'Drive' : 'Fly');
    return (
        <button onClick={() => watch({ ...view, ashore: !view.ashore })}>
            {view.ashore ? 'Swim again' : motion + ' ashore'}
        </button>
    );
}

export function SwimActions(
    { props, session, mode, swimmer, watch, edit }: PlayControls & { readonly edit: (id: string) => void; }
) {
    const { studio } = props;
    const { input, hud, feed, restart } = session;
    return (
        swimmer && mode !== 'Fly' && (
            <div className="hud swim-actions">
                {mode !== 'Follow' && (
                    <button
                        className={mode ? 'follow-fish' : 'follow-fish primary'}
                        aria-description="Bring the fish into view without steering it"
                        onClick={() => watch('Follow')}
                    >
                        <Camera aria-hidden="true" />Follow fish
                    </button>
                )}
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
                {mode === 'Become' && !props.demo && studio.snapshot().world.terrain && (
                    <ShoreTravel session={session} swimmer={swimmer} />
                )}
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
