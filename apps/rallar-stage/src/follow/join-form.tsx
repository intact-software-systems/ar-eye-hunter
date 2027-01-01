import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { useState, type SubmitEvent } from 'react';

import type { JoinRefusal } from './admit-guest.ts';

const NAME_MAX_LENGTH = 24;

interface JoinFormProps {
    readonly refusal: JoinRefusal | undefined;
    readonly isJoining: boolean;
    join(displayName: string): Promise<void>;
}

export function JoinForm({ refusal, isJoining, join }: JoinFormProps) {
    const [isNameRefused, setNameRefused] = useState(false);

    if (refusal === 'invitation-ended') {
        return <JoinRefusalNotice refusal={refusal} page="join" retry={undefined} />;
    }
    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('name')).trim();
        setNameRefused(!isRoomGuestDisplayName(name));
        if (isRoomGuestDisplayName(name)) {
            void join(name);
        }
    };
    return (
        <form className="join" onSubmit={submit}>
            <h1>Join the show</h1>
            <p>No account needed.</p>
            <label htmlFor="name">Your name</label>
            <input id="name" name="name" maxLength={NAME_MAX_LENGTH} autoComplete="nickname" required />
            {isNameRefused && <p className="failure" role="alert">Write a name with letters or numbers.</p>}
            {refusal && <p className="failure" role="alert">{toRefusalText(refusal, 'join')}</p>}
            <button type="submit" disabled={isJoining}>{isJoining ? 'Joining…' : 'Join'}</button>
        </form>
    );
}

interface JoinRefusalNoticeProps {
    readonly refusal: JoinRefusal;
    readonly page: 'join' | 'screen';
    /** Undefined when another try cannot help. */
    readonly retry: (() => Promise<void>) | undefined;
}

export function JoinRefusalNotice({ refusal, page, retry }: JoinRefusalNoticeProps) {
    return (
        <div className="centre" role="alert">
            <p>{toRefusalText(refusal, page)}</p>
            {retry && refusal !== 'invitation-ended' && (
                <button type="button" onClick={() => void retry()}>Try again</button>
            )}
        </div>
    );
}

function toRefusalText(refusal: JoinRefusal, page: 'join' | 'screen'): string {
    switch (refusal) {
        case 'room-full':
            return page === 'join'
                ? 'The show is full, and no place will open soon. Follow it on the big screen.'
                : 'The show is full, so the big screen has no place. Next time, open it before the guests join.';
        case 'invitation-ended':
            return page === 'join'
                ? 'This code no longer works. If the show is still on, scan the code on the big screen again.'
                : 'This link no longer works. Open the big screen again from the host’s page.';
        case 'unreachable':
            return 'Can’t reach the server. Check your connection and try again.';
    }
}
