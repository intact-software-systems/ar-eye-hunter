import { useState } from 'react';

import { readPairingSecret } from '../../read-invitation.ts';
import { gameNightNavigation } from '../game-night-navigation.ts';
import { useRoomVisits } from '../game-night-visits.ts';
import { tableRollout } from '../table-rollout.ts';
import { Gathering, type OpenRoom } from './gathering.tsx';
import '../lobby.css';

export function PairParty({ link, ...openRoom }: OpenRoom & { readonly link: string; }) {
    const parties = useRoomVisits(tableRollout.parties, 'party');
    const [chosen, choose] = useState<string>();
    const secret = readPairingSecret(link);
    const groupId = chosen ?? (parties.length === 1 ? parties[0] : undefined);
    if (secret && groupId) {
        return <Gathering action="resume" value={groupId} pairingSecret={secret} {...openRoom} />;
    }
    return (
        <main className="page lobby night">
            <button className="back" onClick={() => gameNightNavigation.returnToLibrary(false)}>Back to library</button>
            <h1>Connect your party</h1>
            {!secret ? <p role="alert">Invalid pairing link.</p> : (
                <>
                    <p>Open this link on the phone hosting your party.</p>
                    {parties.map((id, index) => (
                        <button key={id} onClick={() => choose(id)}>Review party {index + 1}</button>
                    ))}
                </>
            )}
        </main>
    );
}
