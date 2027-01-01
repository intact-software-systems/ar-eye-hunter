import { ConnectionNotice } from '../connection/connection-notice.tsx';
import type { ShowFollower } from './show-follower.ts';

interface PhoneViewProps {
    readonly view: ShowFollower.State;
    reconnect(): void;
}

export function PhoneView({ view, reconnect }: PhoneViewProps) {
    const { show, displayName, isHostHere, connection } = view;
    return (
        <>
            <header>
                <h1>{show?.showName ?? 'Rallar Stage'}</h1>
                {displayName && <p>You’re in, {displayName}</p>}
            </header>
            <ConnectionNotice connection={connection} reconnect={reconnect} />
            {!isHostHere && <p className="notice" role="status">The host will be right back</p>}
            <div className="centre" aria-live="polite">
                {show?.line
                    ? <p className="line">{show.line}</p>
                    : <p>{show ? 'Watch the big screen.' : 'Getting the show…'}</p>}
            </div>
        </>
    );
}
