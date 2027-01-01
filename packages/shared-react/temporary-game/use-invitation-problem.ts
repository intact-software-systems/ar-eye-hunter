import { useLayoutEffect, useState } from 'react';

import type { TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import type { GroupScope } from '@shared/api/group-types.ts';

import { readTemporaryGameLink } from './temporary-game-link.ts';

/** Where a link that does not open this game was noticed: on arrival or when the visitor chose to join. */
type InvitationProblem = 'arrival' | 'join' | undefined;

function readArrivalProblem(scope: GroupScope): InvitationProblem {
    return location.hash && !readTemporaryGameLink(location.href, location.href, scope) ? 'arrival' : undefined;
}

export function useInvitationProblem(
    entry: TemporaryGameEntry | undefined,
    scope: GroupScope,
    setLink: (link: string) => void
) {
    const [problem, setProblem] = useState(() => readArrivalProblem(scope));
    useLayoutEffect(() => {
        function openInvitation() {
            if (!location.hash) {
                return;
            }
            const invitation = location.href;
            const arrival = readArrivalProblem(scope);
            history.replaceState(null, '', location.pathname + location.search);
            if (!entry) {
                setLink(invitation);
                setProblem(arrival);
            }
        }
        window.addEventListener('hashchange', openInvitation);
        return () => window.removeEventListener('hashchange', openInvitation);
    }, [entry, scope, setLink]);
    return [problem, setProblem] as const;
}
