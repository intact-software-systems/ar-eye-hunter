import type { CSSProperties } from 'react';

import { ConnectionNotice } from '../connection/connection-notice.tsx';
import { JoinCode } from '../show/join-code.tsx';
import { toStageLink } from '../show/stage-link.ts';
import type { ShowFollower } from './show-follower.ts';

interface ScreenViewProps {
    readonly view: ShowFollower.State;
    readonly roomId: string;
    reconnect(): void;
}

/** Text takes an area, so the size at which a line fills the screen falls with the root of its length. */
function toLineFit(line: string): CSSProperties {
    return { '--line-fit': 1 / Math.sqrt(line.length) } as CSSProperties;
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
            {!show && <p className="centre" role="status">Getting the show…</p>}
            <div className="line-area" aria-live="polite">
                {show?.line && <p className="line" style={toLineFit(show.line)}>{show.line}</p>}
            </div>
            {invitationSecret && (
                <aside className={show?.line ? undefined : 'large'}>
                    <JoinCode joinLink={toStageLink(location.origin, { page: 'join', roomId, invitationSecret })} />
                    <div>
                        <h2>Point your phone here to join</h2>
                        <p>No account needed</p>
                    </div>
                </aside>
            )}
        </>
    );
}
