import { ConnectionNotice } from '../connection/connection-notice.tsx';
import { JoinCode } from '../show/join-code.tsx';
import { toStageLink } from '../show/stage-link.ts';
import type { ShowFollower } from './show-follower.ts';

interface ScreenViewProps {
    readonly view: ShowFollower.State;
    readonly roomId: string;
    reconnect(): void;
}

export function ScreenView({ view, roomId, reconnect }: ScreenViewProps) {
    const { show, isHostHere, connection } = view;
    // Without the host nobody renews the invitation, so the code could be an old one.
    const invitationSecret = isHostHere && connection.kind === 'here' ? show?.invitationSecret : undefined;
    return (
        <>
            <header>
                <h1>{show?.showName ?? 'Rallar Stage'}</h1>
            </header>
            <ConnectionNotice connection={connection} reconnect={reconnect} />
            {!isHostHere && <p className="notice" role="status">The host will be right back</p>}
            <div className="centre" aria-live="polite">
                {show?.line
                    ? <p className="line">{show.line}</p>
                    : <p className="welcome">The show starts soon.</p>}
            </div>
            {invitationSecret && (
                <aside className={show?.line ? undefined : 'large'}>
                    <JoinCode joinLink={toStageLink(location.origin, { page: 'join', roomId, invitationSecret })} />
                    <p>
                        Point your phone here to join<br />
                        <small>No account needed</small>
                    </p>
                </aside>
            )}
        </>
    );
}
