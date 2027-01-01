import { once } from 'node:events';
import { createServer } from 'node:http';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';
import { WebSocket } from 'ws';

import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import { attachTables } from '../server/attach-tables.ts';
import { verifyPlayer, type VerifiedPlayer } from '../server/verify-player.ts';

vi.mock('../server/verify-player.ts', () => ({ verifyPlayer: vi.fn() }));

const host: VerifiedPlayer = { authority: 'server', principalId: 'host', groupId: 'table', owner: 'host', gameId: 'ludo', version: 1, count: 2 };
const guest = { ...host, principalId: 'guest' };
const players = new Map<string, VerifiedPlayer>();
const sockets = new Set<WebSocket>();
let server: ReturnType<typeof createServer>;

beforeEach(async () => {
    players.set('host', host);
    players.set('guest', guest);
    vi.mocked(verifyPlayer).mockImplementation(async (_, id) => players.get(String(isApiJsonObject(id) ? id.principalId : id)));
    server = createServer();
    attachTables(server, 'https://rallar.test');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
});

afterEach(async () => {
    for (const socket of sockets) {
        socket.terminate();
    }
    sockets.clear();
    server.close();
    await once(server, 'close');
    vi.useRealTimers();
});

async function connect(id: ApiJsonValue, autoPong = true) {
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing test server');
    }
    const hostPort = '127.0.0.1:' + address.port;
    const socket = new WebSocket('ws://' + hostPort + '/table-play', { origin: 'http://' + hostPort, autoPong });
    sockets.add(socket);
    await once(socket, 'open');
    socket.send(JSON.stringify(id));
    return socket;
}

async function next(socket: WebSocket) {
    return new Promise<{ closed?: number; reason?: string; match?: { id: string; }; proposal?: { id: string; }; }>((resolve) => {
        socket.once('message', (frame) => resolve(JSON.parse(frame.toString())));
        socket.once('close', (code, reason) => resolve({ closed: code, ...(reason.length && { reason: reason.toString() }) }));
    });
}

async function advanceHeartbeat(socket: WebSocket) {
    const ping = once(socket, 'ping');
    await vi.advanceTimersByTimeAsync(15000);
    await ping;

    // The server must read our automatic pong before it can reply to this ping.
    const reply = once(socket, 'pong');
    socket.ping();
    await reply;
}

it('cannot create a fresh game when reconnecting to a lost table', async () => {
    vi.mocked(verifyPlayer).mockResolvedValueOnce(host);
    const restored = await connect({ reconnect: true });
    expect(await next(restored)).toEqual({ closed: 4004 });
});

it('rechecks waiting players before a final join can disclose a match', async () => {
    const first = await connect('host');
    expect(await next(first)).toMatchObject({ ready: 1 });
    players.delete('host');
    const update = next(first);
    const arriving = next(await connect('guest'));
    expect(await update).toEqual({ closed: 4001 });
    expect(await arriving).not.toHaveProperty('match');
});

it.each([{ authority: 'host' as const }, { owner: 'guest' }, { count: 4 }, { gameId: 'other' }, { version: 2 }])(
    'refuses a changed table identity at join %j',
    async (change) => {
        const first = await connect('host');
        await next(first);
        players.set('guest', { ...guest, ...change });
        const joining = await connect('guest');
        expect(await next(joining)).toEqual({ closed: 4003 });
    }
);

it('cannot advance or disclose another hand after a player loses membership', async () => {
    const first = await connect('host');
    await next(first);
    const joining = await connect('guest');
    const { match } = await next(joining);
    players.delete('guest');
    const rejected = next(joining);
    const held = next(first);
    first.send(JSON.stringify({ id: match!.id, revision: 0, kind: 'resign' }));
    expect(await rejected).toEqual({ closed: 4001 });
    expect(await held).toMatchObject({ match: { id: match!.id, revision: 0 }, paused: true });
    players.set('guest', guest);
    const restored = await connect('guest');
    expect(await next(restored)).toMatchObject({ match: { id: match!.id, revision: 1 }, paused: false, seat: 1 });
});

it('expires a silent peer, pauses play and closes the room after the grace period', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = await connect('host');
    await next(first);
    const started = next(first);
    const silent = await connect('guest', false);
    await Promise.all([started, next(silent)]);

    await advanceHeartbeat(first);
    const closed = once(silent, 'close');
    const paused = next(first);
    await advanceHeartbeat(first);
    await closed;
    expect(await paused).toMatchObject({ paused: true });

    const ended = once(first, 'close');
    for (let i = 0; i < 3; i++) {
        await advanceHeartbeat(first);
    }
    await vi.advanceTimersByTimeAsync(15000);
    const [code, reason] = await ended;
    expect([code, String(reason)]).toEqual([4004, 'away']);
});

it('ends play when leaving during a pending command, even if the tab closes immediately', async () => {
    const first = await connect('host');
    await next(first);
    const joining = await connect('guest');
    const { match } = await next(joining);
    const delayed = Promise.withResolvers<VerifiedPlayer>();
    vi.mocked(verifyPlayer).mockImplementationOnce(() => delayed.promise);
    const ended = next(joining);
    first.send(JSON.stringify({ id: match!.id, revision: 0, kind: 'resign' }));
    first.send(JSON.stringify('leave'));
    first.close();
    await once(first, 'close');
    delayed.resolve(host);
    expect(await ended).toEqual({ closed: 4004, reason: 'left' });
});

it('recovers the same seat while a previous socket still has a command undergoing checks', async () => {
    const first = await connect('host');
    await next(first);
    const joining = await connect('guest');
    const { match } = await next(joining);
    const delayed = Promise.withResolvers<VerifiedPlayer>();
    const validating = Promise.withResolvers<void>();
    vi.mocked(verifyPlayer).mockImplementationOnce(() => {
        validating.resolve();
        return delayed.promise;
    });
    first.send(JSON.stringify({ id: match!.id, revision: 0, kind: 'resign' }));
    await validating.promise;
    const old = next(first);
    const restored = await connect('host');
    const ready = next(restored);
    expect(await old).toEqual({ closed: 4003 });
    delayed.resolve(host);
    expect(await ready).toMatchObject({ seat: 0, match, paused: false });
});

it('accepts concurrent votes only once from each participant', async () => {
    const first = await connect('host');
    await next(first);
    const joining = await connect('guest');
    const { match } = await next(joining);
    const result = next(first);
    first.send(JSON.stringify({ id: match!.id, revision: 0, kind: 'resign' }));
    expect(await result).toMatchObject({ match: { revision: 1 } });
    const vote = JSON.stringify({ id: match!.id, revision: 1, kind: 'rematch' });
    const voters = Promise.withResolvers<string>();
    first.on('message', (frame) => {
        const update = JSON.parse(frame.toString());
        if (update.match.id !== match!.id) {
            voters.resolve(update.match.id);
        }
    });
    first.send(vote);
    first.send(vote);
    joining.send(vote);
    expect(await voters.promise).not.toEqual(match!.id);
});

it('restores both server seats and their votes without a creator checkpoint', async () => {
    players.set('host', { ...host, gameId: 'chess' });
    players.set('guest', { ...guest, gameId: 'chess' });
    expect(await next(await connect('guest'))).toEqual({ closed: 4003 });
    const owner = { principalId: 'host', serverClassics: true };
    const visitor = { principalId: 'guest', serverClassics: true };
    const first = await connect(visitor);
    expect(await next(first)).toMatchObject({ ready: 1, seat: 1, authority: 'server' });
    const started = next(first);
    const creator = await connect(owner);
    const { match } = await next(creator);
    await started;
    const command = { id: match!.id, revision: 0, kind: 'turn', action: 'e4', series: '' };
    const played = next(first);
    creator.send(JSON.stringify(command));
    expect(await played).toMatchObject({ match: { revision: 1, history: ['e4'] } });
    const paused = next(first);
    creator.close();
    expect(await paused).toMatchObject({ paused: true });
    const returned = await connect({ ...visitor, reconnect: true });
    expect(await next(returned)).toMatchObject({ seat: 1, paused: true, match: { id: match!.id, history: ['e4'] } });
    expect(await next(await connect('host'))).toEqual({ closed: 4003 });
    const restored = await connect({ ...owner, reconnect: true });
    expect(await next(restored)).toMatchObject({ seat: 0, paused: false, match: { id: match!.id, history: ['e4'] } });
    const finished = next(restored);
    returned.send(JSON.stringify({ ...command, kind: 'resign', revision: 1 }));
    expect(await finished).toMatchObject({ match: { revision: 2, result: { winner: 0 } } });
    const voted = next(restored);
    restored.send(JSON.stringify({ ...command, kind: 'rematch', revision: 2 }));
    expect(await voted).toMatchObject({ voted: true });
    const again = await connect({ ...owner, reconnect: true });
    expect(await next(again)).toMatchObject({ votes: 1, voted: true, match: { id: match!.id } });
});

it('requires both seats to support server classics before proposing or resuming one', async () => {
    players.set('host', { ...host, gameId: 'chess', authority: 'host' });
    players.set('guest', { ...guest, gameId: 'chess', authority: 'host' });
    const owner = await connect({ principalId: 'host', serverClassics: true });
    await next(owner);
    const ready = next(owner);
    const guestSocket = await connect('guest');
    expect(await ready).toMatchObject({ ready: 2, serverClassics: false });
    const command = { kind: 'suggest-server', game: 'hex', version: 1, id: 'finished', revision: 5, series: '' };
    const declined = next(owner);
    owner.send(JSON.stringify(command));
    expect(await declined).not.toHaveProperty('proposal');

    const upgraded = next(owner);
    const guestClosed = once(guestSocket, 'close');
    const visitor = await connect({ principalId: 'guest', serverClassics: true, reconnect: true });
    await guestClosed;
    expect(await upgraded).toMatchObject({ serverClassics: true });
    const suggested = next(owner);
    owner.send(JSON.stringify(command));
    const { proposal } = await suggested;
    expect(proposal).toMatchObject({ game: 'hex', authority: 'server', votes: 1 });
    expect(await next(await connect('guest'))).toEqual({ closed: 4003 });
    const accepted = next(owner);
    visitor.send(JSON.stringify({ ...command, kind: 'agree-server', proposal: proposal!.id }));
    expect(await accepted).toMatchObject({ game: 'hex', authority: 'server', match: { revision: 0 } });
    expect(await next(await connect('guest'))).toEqual({ closed: 4003 });
});

it('keeps what one player pressed while another returned on a new connection', async () => {
    const first = await connect('host');
    await next(first);
    const joining = await connect('guest');
    const { match } = await next(joining);
    const delayed = Promise.withResolvers<VerifiedPlayer>();
    const validating = Promise.withResolvers<void>();
    vi.mocked(verifyPlayer).mockImplementationOnce(() => {
        validating.resolve();
        return delayed.promise;
    });
    const updated = next(joining);
    joining.send(JSON.stringify({ id: match!.id, revision: 0, kind: 'resign' }));
    await validating.promise;
    const replaced = next(first);
    await connect('host');
    expect(await replaced).toEqual({ closed: 4003 });
    delayed.resolve(host);
    expect(await updated).toMatchObject({ paused: false, match: { id: match!.id, revision: 1 } });
});

it.each(['before', 'after'])('keeps what one player pressed just %s another lost the connection', async (pressed) => {
    const first = await connect('host');
    await next(first);
    const joining = await connect('guest');
    const { match } = await next(joining);
    const delayed = Promise.withResolvers<VerifiedPlayer>();
    const validating = Promise.withResolvers<void>();
    vi.mocked(verifyPlayer).mockImplementationOnce(() => {
        validating.resolve();
        return delayed.promise;
    });
    const press = () => joining.send(JSON.stringify({ id: match!.id, revision: 0, kind: 'resign' }));
    const paused = vi.fn();
    const resumed = Promise.withResolvers<void>();
    joining.on('message', (frame) => {
        const update = JSON.parse(frame.toString());
        if (update.paused) {
            paused();
        }
        else if (paused.mock.calls.length) {
            resumed.resolve(update);
        }
    });
    if (pressed === 'before') {
        press();
        await validating.promise;
    }
    first.close();
    await once(first, 'close');
    await validating.promise;
    if (pressed === 'after') {
        press();
        // The server has read the press once it answers this ping.
        const read = once(joining, 'pong');
        joining.ping();
        await read;
    }
    delayed.resolve(pressed === 'before' ? host : guest);
    await vi.waitFor(() => expect(paused.mock.calls.length).toBeGreaterThanOrEqual(pressed === 'before' ? 1 : 2));
    await connect('host');
    expect(await resumed.promise).toMatchObject({ match: { id: match!.id, revision: 1 } });
});
