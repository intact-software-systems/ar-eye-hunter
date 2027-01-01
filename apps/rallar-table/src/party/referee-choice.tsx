import type { FriendAuthority } from '../private/private-table-rules.ts';

export const newTableReferee: FriendAuthority = 'server';

interface RefereeChoiceProps {
    readonly authority: FriendAuthority;
    readonly label: string;
    choose(authority: FriendAuthority): void;
}

export function RefereeChoice({ authority, label, choose }: RefereeChoiceProps) {
    return (
        <label>
            {label}{' '}
            <select value={authority} onChange={(event) => choose(event.target.value === 'server' ? 'server' : 'host')}>
                <option value="host">Host</option>
                <option value="server">Server</option>
            </select>
        </label>
    );
}

export function RefereeNotice({ authority }: { readonly authority: FriendAuthority; }) {
    return authority === 'server'
        ? <p>Server referee. Play pauses for up to a minute if a player disconnects. Leaving ends the table.</p>
        : (
            <p>
                Hosted by a player. Play with someone you trust. The host can cheat by modifying the game in their
                browser. The match ends if the host closes the tab.
            </p>
        );
}
