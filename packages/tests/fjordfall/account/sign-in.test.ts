import { afterEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import { connectRoom } from '../../../../apps/fjordfall/src/multiplayer/connect-room.ts';
import { RoomAdmissionError } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import { createRefusedSignIn } from '../../shared-web/auth/create-refused-sign-in.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

it('tells the player why the server refused the account when a room opens', async () => {
    vi.spyOn(rallar.auth, 'registerAndLogin').mockRejectedValue(
        createRefusedSignIn({ request: 'register', status: 401, message: 'Missing bearer token', retryAfterMs: null })
    );
    const refused = connectRoom({ username: 'ada', password: 'secret-1', register: true, roomId: '' });
    await expect(refused).rejects.toBeInstanceOf(RoomAdmissionError);
    await expect(refused).rejects.toThrow('New accounts cannot be registered here. Log in with an account you have.');
});
