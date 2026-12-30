import { useState } from 'react';

import { needsInvitationCode } from '@shared-web/browser/auth/to-sign-in-failure.ts';

/** What a form shows after a refused sign-in. Once the server asked for an invitation code, its field stays. */
export function useSignInFailure() {
    const [message, setMessage] = useState('');
    const [asksInvitationCode, setAsksInvitationCode] = useState(false);

    function show(failure: Error) {
        setMessage(failure.message);
        setAsksInvitationCode((asked) => asked || needsInvitationCode(failure));
    }
    return { message, asksInvitationCode, show, clear: () => setMessage('') };
}
