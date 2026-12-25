import type { APIRequestContext } from '@playwright/test';

import type { AuthSession } from '@shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { AlmSevereRoomReading } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import type { RallarBlackBoxDistributedGroupRef } from '../../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import { readDisposedResponse } from '../read-disposed-response.ts';

export interface StartRoomReadingsInput {
    readonly request: Pick<APIRequestContext, 'get'>;
    /** Where the API itself listens, so that no relay is in the way of a reading. */
    readonly apiListenBaseUrl: string;
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** A member's: its page shares the 300 reads a minute the API allows a client, of which these take 60. */
    readonly session: Pick<AuthSession, 'accessToken' | 'clientId'>;
}

export interface RoomReadings {
    /** The readings taken so far, in order. */
    readonly readings: readonly AlmSevereRoomReading[];
    /** Resolves once the reading under way is among them. */
    stop(): Promise<void>;
}

const READING_INTERVAL_MS = 1000;
/** A reading that took longer says nothing of the second it was for. */
const READING_TIMEOUT_MS = 1000;

/** Reads the room's sessions once a second; a read that gives no answer is one of the readings. */
export function startRoomReadings(input: StartRoomReadingsInput): RoomReadings {
    const readings: AlmSevereRoomReading[] = [];
    const stopping = new AbortController();
    const taken = takeReadings(input, readings, stopping.signal);
    return {
        readings,
        stop: async () => {
            stopping.abort();
            await taken;
        }
    };
}

async function takeReadings(
    input: StartRoomReadingsInput,
    readings: AlmSevereRoomReading[],
    stopping: AbortSignal
): Promise<void> {
    let nextAtEpochMs = Date.now();
    while (!stopping.aborted) {
        readings.push(await readRoom(input));
        nextAtEpochMs = Math.max(nextAtEpochMs + READING_INTERVAL_MS, Date.now());
        await sleepWithAbortReason(nextAtEpochMs - Date.now(), stopping, () => stopping.reason).catch(() => undefined);
    }
}

async function readRoom(
    { request, apiListenBaseUrl, group, session }: StartRoomReadingsInput
): Promise<AlmSevereRoomReading> {
    const url = `${apiListenBaseUrl}/api/state/apps/${encodeURIComponent(group.applicationId)}` +
        `/workspaces/${encodeURIComponent(group.workspaceId)}/groups/${encodeURIComponent(group.groupId)}`;
    const headers = { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
    try {
        const answer = await readDisposedResponse(
            await request.get(url, { headers, timeout: READING_TIMEOUT_MS }),
            async (response) =>
                response.ok()
                    ? decodeActiveSessionIds(await response.json())
                    : Either.ofLeft<string, readonly string[]>(`HTTP ${response.status()}`)
        );
        return { atEpochMs: Date.now(), answer };
    }
    catch (error) {
        return { atEpochMs: Date.now(), answer: Either.ofLeft(toError(error).message) };
    }
}

function decodeActiveSessionIds(snapshot: ApiJsonValue): Either<string, readonly string[]> {
    const sessions = isApiJsonObject(snapshot) ? snapshot.activeSessions : undefined;
    if (!Array.isArray(sessions)) {
        return Either.ofLeft('the snapshot holds no activeSessions');
    }
    const sessionIds = sessions.map((session: ApiJsonValue) =>
        isApiJsonObject(session) && typeof session.sessionId === 'string'
            ? Either.ofRight<string, string>(session.sessionId)
            : Either.ofLeft<string, string>('an active session of the snapshot has no sessionId')
    );
    const [issue] = EitherCollectors.toListFoldLefts(sessionIds);
    return issue === undefined ? Either.ofRight(EitherCollectors.toListFoldRights(sessionIds)) : Either.ofLeft(issue);
}
