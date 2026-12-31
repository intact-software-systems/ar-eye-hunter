import { useState, type ReactNode } from 'react';

import type { AuthSession } from '@shared/api/api-config.ts';
import {
    decodeGamePublicationView,
    gamePublicationPath,
    isGamePublicationId
} from '@shared/api/discovery/game-publication.ts';
import type { GroupScope } from '@shared/api/group-types.ts';

import { AccountSignIn } from '../game-publication/account-sign-in.tsx';
import { useGamePublication } from '../game-publication/use-game-publication.ts';

interface PublicGameViewerProps {
    readonly scope: GroupScope;
    readonly renderPublic: ((view: object) => ReactNode) | undefined;
}

interface PublicGameScreenProps {
    readonly session: AuthSession;
    readonly path: string;
    readonly label: string;
    readonly renderPublic: (view: object) => ReactNode;
}

export function PublicGameViewer({ scope, renderPublic }: PublicGameViewerProps) {
    const query = new URLSearchParams(location.search);
    const action = query.has('watch') ? 'watch' : 'exhibition';
    const id = query.get(action);
    if (!renderPublic || query.size !== 1 || location.hash || !isGamePublicationId(id)) {
        return <p role="alert">This viewing link is unavailable.</p>;
    }
    const path = gamePublicationPath(scope) + '/publications/' + id + '/' + action;
    const label = action === 'watch' ? 'Watch' : 'View exhibition';
    return (
        <section className="game-entry">
            <p>
                Sign in with Rallar for read-only access in {scope.workspaceId}. You won’t join the room or take a seat.
            </p>
            <AccountSignIn sharedScreen baseUrl={location.origin} scope={scope}>
                {(session) => (
                    <PublicGameScreen session={session} path={path} label={label} renderPublic={renderPublic} />
                )}
            </AccountSignIn>
            <a href={location.pathname}>Exit viewer</a>
        </section>
    );
}

function PublicGameScreen(props: PublicGameScreenProps) {
    const [watching, setWatching] = useState(false);
    return watching
        ? <PublicGameDisplay {...props} />
        : <button onClick={() => setWatching(true)}>{props.label}</button>;
}

function PublicGameDisplay({ session, path, renderPublic }: PublicGameScreenProps) {
    const response = useGamePublication({ session, path, baseUrl: location.origin, decode: decodeGamePublicationView });
    return response ? renderPublic(response.view) : <p role="status">No current view. Checking access…</p>;
}
