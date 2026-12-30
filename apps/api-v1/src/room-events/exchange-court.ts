import { readRoomGuestSession } from '@shared-server/http/room-guest-request.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toEventCourtGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import { decodeCourtCommand } from '@shared-server/rallar-system/room-events/launch/command.ts';
import type { CourtExchange } from '@shared-server/rallar-system/room-events/launch/court-exchange.ts';
import { requireExactKeys, requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';
import type { Context } from 'hono';
import { toApiMutationRouteFailure } from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import type { RoomEventRouteDependencies } from './register-room-event-routes.ts';

interface ExchangeCourtInput {
    readonly context: Context;
    readonly lobby: GroupRef;
    readonly dependencies: RoomEventRouteDependencies;
    readonly authenticate: () => Promise<IssuedAuthSession>;
}
export async function exchangeCourt({ context, lobby, dependencies, authenticate }: ExchangeCourtInput) {
    const { exchange } = dependencies.events;
    const action = context.req.param('action');
    const origin = context.req.header('origin');
    if (!exchange || !origin) {
        throw new TypeError('Court exchange unavailable.');
    }
    const body = requireRecord(await context.req.json(), 'Exchange');
    const base = { lobby, origin, action, requestId: crypto.randomUUID() };
    if (action === 'collect') {
        requireExactKeys(body, ['groupId', 'occurrence'], 'Collect');
        const { clientId, sessionId } = await authenticate();
        return context.json(
            await submitCourtCommand(exchange, context, { ...base, ...body, principalId: clientId, sessionId })
        );
    }
    if (!isGuestInvitationVerifier(body.code)) {
        throw new TypeError('Invalid exchange.');
    }
    const digest = computeSha256CanonicalJson({ lobby, code: body.code });
    if (action === 'issue') {
        requireExactKeys(body, ['code', 'offer'], 'Launch');
        const { clientId, sessionId } = await authenticate();
        await submitCourtCommand(exchange, context, {
            ...base,
            principalId: clientId,
            sessionId,
            digest,
            offer: body.offer
        });
        const { policy } = await exchange.current(lobby, digest);
        return context.json({ launchUrl: policy.launchUrl });
    }
    requireExactKeys(body, ['code', 'secret', 'origin'], 'Redemption');
    if (action !== 'redeem' || origin !== body.origin || !isGuestInvitationVerifier(body.secret)) {
        throw new TypeError('Invalid exchange.');
    }
    return redeemCourt({
        context,
        exchange,
        dependencies,
        lobby,
        origin,
        digest,
        requestId: base.requestId,
        secret: body.secret
    });
}

interface CourtRedemption extends Pick<ExchangeCourtInput, 'context' | 'dependencies' | 'lobby'> {
    readonly exchange: CourtExchange;
    readonly origin: string;
    readonly digest: string;
    readonly requestId: string;
    readonly secret: string;
}

async function redeemCourt(redemption: CourtRedemption) {
    const { context, exchange, dependencies, lobby, origin, digest, requestId } = redemption;
    const { grant, destination } = await exchange.current(lobby, digest);
    const { room, matchId, returnUrl } = destination;
    const secret = computeSha256CanonicalJson({ room, clientId: grant.clientId, secret: redemption.secret });
    const credential = await toEventCourtGuestCredential(room, grant.clientId, secret);
    await submitCourtCommand(exchange, context, {
        lobby,
        origin,
        requestId,
        action: 'redeem',
        digest,
        sessionId: credential.sessionId,
        accessTokenDigest: await hashAuthSecret(credential.accessToken)
    });
    const verified = await exchange.current(lobby, digest);
    if (
        verified.grant.expiresAtEpochMs <= dependencies.nowEpochMs() ||
        verified.grant.sessionId !== credential.sessionId || verified.destination.matchId !== matchId
    ) {
        throw new TypeError('Court assignment changed.');
    }
    const session = await readCourtSession(dependencies, room, credential);
    return context.json({
        room,
        matchId,
        returnUrl,
        origin,
        access: { ...credential, issuedAtEpochMs: session.issuedAtEpochMs, expiresAtEpochMs: session.expiresAtEpochMs }
    });
}

async function submitCourtCommand(exchange: CourtExchange, context: Context, input: object) {
    const decoded = decodeCourtCommand(input);
    const command = decoded.action === 'collect'
        ? decoded
        : { ...decoded, requestId: computeSha256CanonicalJson({ ...decoded, requestId: null }) };
    const result = await exchange.operation.submit({ command, traceId: readApiRequestTraceId(context) });
    if (result.left) {
        throw toApiMutationRouteFailure(result.left);
    }
    return result.right!;
}

async function readCourtSession(
    dependencies: RoomEventRouteDependencies,
    room: GroupRef,
    credential: Awaited<ReturnType<typeof toEventCourtGuestCredential>>
) {
    const request = new Headers({
        authorization: 'Bearer ' + credential.accessToken,
        'x-client-id': credential.clientId
    });
    const session = await readRoomGuestSession({
        request: { header: (name) => request.get(name) ?? undefined },
        roomRef: room,
        readSnapshot: dependencies.readRoom,
        nowEpochMs: dependencies.nowEpochMs
    });
    if (!session) {
        throw new TypeError('Court admission unavailable.');
    }
    return session;
}
