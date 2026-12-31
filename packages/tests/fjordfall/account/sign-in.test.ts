import { afterEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import { signIn } from '../../../../apps/fjordfall/src/account/sign-in.ts';
import { createRefusedSignIn } from '../../shared-web/auth/create-refused-sign-in.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

it('tells the player why the server refused a new account', async () => {
    vi.spyOn(rallar.auth, 'registerAndLogin').mockRejectedValue(
        createRefusedSignIn({ request: 'register', status: 401, message: 'Missing bearer token', retryAfterMs: null })
    );
    await expect(signIn({ username: 'ada', password: 'secret-1', register: true, invitationCode: '' })).rejects.toThrow(
        'New accounts cannot be registered here. Log in with an account you have.'
    );
});
