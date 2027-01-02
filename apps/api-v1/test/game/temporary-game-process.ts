import { readFreePort } from '@shared-test/read-free-port.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';
import { randomBytes } from 'node:crypto';

import { sketchGame } from '../../../rallar-party/server/sketch-game.ts';
import { triviaGame } from '../../../rallar-party/server/trivia-game.ts';
import {
    createTemporaryGameEnvironment,
    temporaryPlayerRoomPolicy
} from '../../src/game/temporary-game-environment.ts';

const PARTY_ROOT = new URL('../../../rallar-party', import.meta.url).pathname;
const START_POLL_MS = 100;

export interface TemporaryGameProcess {
    readonly baseUrl: string;
    readonly child: Bun.Subprocess;
}

export interface TemporaryGameGuest {
    readonly gamePath: string;
    readonly headers: Readonly<Record<string, string>>;
}

/** The entry that serves Trivia, with publications, and Sketch on the in-memory profile and no env files. */
export async function startTemporaryGameProcess(): Promise<TemporaryGameProcess> {
    const port = readFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const child = Bun.spawn({
        cmd: [process.execPath, '--no-env-file', 'run', 'server/api.ts'],
        cwd: PARTY_ROOT,
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'inherit',
        env: {
            PATH: process.env['PATH'] ?? '',
            ...createTemporaryGameEnvironment({
                origin: baseUrl,
                port,
                bindings: [triviaGame.binding, sketchGame.binding],
                roomPoliciesByApplication: {
                    [triviaGame.binding.applicationId]: temporaryPlayerRoomPolicy(6),
                    [sketchGame.binding.applicationId]: temporaryPlayerRoomPolicy(2)
                }
            })
        }
    });
    while (!await isAnswering(baseUrl)) {
        if (child.exitCode !== null) {
            throw new Error(`The game server exited with ${child.exitCode} before it answered.`);
        }
        await Bun.sleep(START_POLL_MS);
    }
    return { baseUrl, child };
}

export async function createTemporaryGameGuest(baseUrl: string): Promise<TemporaryGameGuest> {
    const { applicationId, workspaceId } = triviaGame.binding;
    const roomsPath = `/api/state/apps/${applicationId}/workspaces/${workspaceId}/temporary-rooms`;
    const response = await fetch(baseUrl + toApiMutationRequestPath(roomsPath, crypto.randomUUID()), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            guestSecret: randomBytes(32).toString('hex'),
            invitationVerifier: await hashRoomInvitationSecret(randomBytes(32).toString('hex'))
        })
    });
    const admission = await response.json();
    if (!isTemporaryRoomAdmission(admission)) {
        throw new Error(`The game server answered ${response.status} to a new room: ${JSON.stringify(admission)}`);
    }
    const { room, access } = admission;
    return {
        gamePath: `/api/games/${applicationId}/${workspaceId}/${room.groupId}`,
        headers: { authorization: `Bearer ${access.accessToken}`, 'x-client-id': access.clientId }
    };
}

async function isAnswering(baseUrl: string): Promise<boolean> {
    return await fetch(`${baseUrl}/api/config`).then((response) => response.ok, () => false);
}
