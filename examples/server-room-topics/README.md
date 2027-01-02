# Server Room Topics

Use custom Rallar Server WS topics when a server process needs to validate,
observe, transform, or suppress browser room traffic. Define explicit room
topics for app protocols; leave built-in Rallar topics to the middleware.

```ts
import type {
    RallarServerApplication,
    RallarServerRuntime
} from '@shared-server/rallar-server/rallar-server-application.ts';

interface Ping {
    roomId: string;
    nonce: string;
}

interface Pong {
    roomId: string;
    nonce: string;
    serverAtEpochMs: number;
}

export function installRoomDiagnosticsTopic(
    rallar: RallarServerApplication<RallarServerRuntime, unknown>
) {
    rallar.ws.defineTopic<Ping>({
        topicId: 'room.demo.ping',
        typeId: 'room.demo.ping.v1',
        scope: 'room',
        participation: 'members',
        fanout: 'none',
        maxPayloadBytes: 1024,
        validate: (value, context) =>
            isPing(value) &&
            context.roomId !== undefined &&
            value.roomId === context.roomId,
        authorize: (_message, context) =>
            context.roomId !== undefined &&
            context.senderId.length > 0
    });

    rallar.ws.proxy<Ping>({
        from: {
            topicId: 'room.demo.ping',
            typeId: 'room.demo.ping.v1'
        },
        suppressDefaultFanout: true,
        transform: (message) => ({
            ...message.raw,
            route: {
                ...message.raw.route,
                topicId: 'room.demo.pong'
            },
            payload: {
                ...message.raw.payload,
                typeId: 'room.demo.pong.v1',
                resource: JSON.stringify(
                    {
                        roomId: message.payload.roomId,
                        nonce: message.payload.nonce,
                        serverAtEpochMs: Date.now()
                    } satisfies Pong
                )
            }
        }),
        targets: (_message, context) => ({
            mode: 'unicast',
            toPeerId: context.senderId
        }),
        fanout: 'live-only'
    });

    rallar.ws.on<Ping>(
        {
            topicId: 'room.demo.ping',
            typeId: 'room.demo.ping.v1'
        },
        (message, context) => {
            recordRoomPing(context.roomId, context.senderId, message.payload.nonce);
        }
    );
}

function isPing(value: unknown): value is Ping {
    if (!value || typeof value !== 'object') {
        return false;
    }

    const candidate = value as Partial<Ping>;
    return typeof candidate.roomId === 'string' &&
        typeof candidate.nonce === 'string';
}

function recordRoomPing(
    roomId: string | undefined,
    senderId: string,
    nonce: string
): void {
    console.debug('room ping', { roomId, senderId, nonce });
}
```

Room topics should use `scope: 'room'` and validate that payload room identity
matches `context.roomId`. When application/workspace scope matters, prefer
targets and resolvers that carry `GroupRef` instead of a bare room ID.

Use `fanout: 'none'` when the server fully handles the message, `live-only` for
ephemeral replies, and `outbox` for at-least-once WS delivery through QueueBox.

Every topic declares its `participation`. `members` lets every active member of
the room publish and reaches every live member session. `granted` restricts the
topic to the room's publication grants: only principals an owner or admin
granted `publish` on this exact topic may publish, only the live sessions of
principals granted `subscribe` that subscribed to the topic receive, and only
the server producers listed in
`serverProducerIds` may publish from the server, naming themselves as
`producerId`:

```ts
interface Headline {
    headline: string;
}

rallar.ws.defineTopic<Headline>({
    topicId: 'room.demo.feed',
    typeId: 'room.demo.feed.v1',
    scope: 'room',
    participation: 'granted',
    serverProducerIds: ['demo-feed'],
    fanout: 'outbox'
});
```

A topic whose id starts with `room.granted.` is granted without a definition;
its definition, where there is one, must say `granted` too. A granted topic
needs `scope: 'room'`, and one `topicId` has one
participation. The server refuses a publication without a grant with the NACK
reason `no-publish-grant`, and a server publish whose producer the topic does
not list with `status: 'refused'`. The browser channel on a granted topic
declares `access: 'granted'`; its room multicasts ride RTC, signed by the
sender's session and verified at every hop, under `rtc` and
`rtc-with-ws-fallback`. Any other send on it goes over WS under
`rtc-with-ws-fallback`, `ws-then-rtc` and `ws`, and is refused `unsupported`
under `rtc`. A browser session
receives the topic once it calls the channel's
`subscribe(listener)`, which returns a `RallarTopicSubscription` token that
renews itself, re-subscribes after a reconnect and releases on
`unsubscribe()`. A token that ends `refused` or `lapsed` has detached its
listener: call `subscribe(listener)` again, for example once the grant is given.
Keep a token that still reads `active`, or `unsubscribe()` it first: each live
token receives its own copy of every message.
Owners and admins grant with `rooms.grantTopic` and revoke with
`rooms.revokeTopic`; each takes `{ publish, subscribe }` and changes only the
permissions that are `true`.
