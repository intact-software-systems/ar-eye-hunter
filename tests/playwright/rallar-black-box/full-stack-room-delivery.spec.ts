import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

import { computeLayoutAgreement } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { readFullStackConfig, type FullStackUser } from './full-stack-helpers.ts';

const config = readFullStackConfig();
const modules = '/@fs' + fileURLToPath(new URL('../../../packages/', import.meta.url));
const pageUrl = '/@fs' + fileURLToPath(new URL('../../../examples/room-scoreboard/index.html', import.meta.url));

interface Probe {
    readonly marker: string;
    readonly roomRef: GroupRef;
}

interface OpenClientInput {
    readonly page: Page;
    readonly user: FullStackUser;
    readonly roomRef: GroupRef;
    readonly action: 'optimistic' | 'match' | 'join' | 'hold';
}

test.skip(() => test.info().project.metadata.localMixedRtc !== true, 'Uses the local memory and ICE stack.');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

for (const mode of ['optimistic', 'agreement', 'match'] as const) {
    test(`room delivery with one late neighbor (${mode})`, async ({ browser, page, baseURL }) => {
        const started = performance.now();
        const roomRef = { applicationId: config.applicationId, workspaceId: 'default', groupId: crypto.randomUUID() };
        const second = await browser.newPage({ baseURL });
        const third = await browser.newPage({ baseURL });
        try {
            const sender = await openClient({
                page,
                user: config.userA,
                roomRef,
                action: mode === 'match' ? 'match' : 'optimistic'
            });
            const early = await openClient({ page: second, user: config.userB, roomRef, action: 'join' });
            const late = await openClient({ page: third, user: config.userC, roomRef, action: 'hold' });
            const clients = [sender, early, late];
            if (mode === 'match') {
                await startMatch(clients);
            }
            const [senderId, earlyId, lateId] = await Promise.all(
                clients.map((peer) => peer.evaluate(({ sessionId }) => sessionId))
            );
            const desired = [earlyId, lateId].sort();
            await expect.poll(() => late.evaluate(({ holding }) => holding()), { timeout: 20_000 }).toBe(true);
            await expect.poll(() =>
                sender.evaluate(({ lane }) => {
                    const { desiredPeerIds, readyPeerIds } = lane.status().rtc;
                    return { desired: [...desiredPeerIds].sort(), ready: readyPeerIds };
                }), { timeout: 20_000 }).toEqual(
                    mode === 'match' ? { desired: [], ready: [] } : { desired, ready: [earlyId] }
                );

            if (mode === 'agreement') {
                await verifyLayoutBarrier(clients, [senderId, earlyId, lateId], roomRef);
                return;
            }

            const initialAt = performance.now();
            const first = await sender.evaluate(
                ({ send }, match) => send('initial', match ? { waitForReady: false } : {}),
                mode === 'match'
            );
            const initial = { senderId, data: { roomRef, marker: 'initial' } };
            if (mode === 'match') {
                expect(first).toEqual({ status: 'no-targets', desired: [], selected: [], roomRef });
                expect(await sender.evaluate(async ({ formation }) => (await formation.readView()).lifecycleState))
                    .toBe('connecting');
            }
            else {
                expect(first).toEqual({ status: 'partial', desired, selected: [earlyId], roomRef });
                await expect.poll(() => early.evaluate(({ raw }) => raw)).toEqual([initial]);
            }
            const firstObserved = performance.now();
            async function submit() {
                const receipt = await sender.evaluateHandle(({ submit }) => submit());
                const admission = await receipt.evaluate(({ admitted, ready }) => ({
                    admitted,
                    ready: [...ready].sort()
                }));
                expect(admission).toEqual({ admitted: true, ready: mode === 'match' ? desired : [earlyId] });
                return receipt;
            }
            const pending = mode === 'optimistic' ? await submit() : undefined;
            const release = async () => {
                const started = performance.now();
                await late.evaluate(({ release }) => release());
                return started;
            };
            let released: number;
            let identity: GroupLayoutIdentity | undefined;
            if (mode === 'optimistic') {
                const waiting = await sender.evaluateHandle(({ lane }) => ({
                    ready: lane.wait({ connect: false, timeoutMs: 15_000 })
                }));
                released = await release();
                const opened = await waiting.evaluate(async ({ ready }) => {
                    const { rtc, roomRef } = await ready;
                    return {
                        roomRef,
                        state: rtc.state,
                        ready: [...rtc.readyPeerIds].sort(),
                        identity: rtc.acceptedLayoutIdentity
                    };
                });
                identity = opened.identity;
                expect(opened).toMatchObject({ roomRef, state: 'open', ready: desired });
            }
            else {
                released = await release();
                const activation = await Promise.all(clients.map((client) =>
                    client.evaluate(async ({ formation }) => {
                        const result = await formation.waitForStage('active', { timeoutMs: 25_000 });
                        return {
                            status: result.status,
                            stage: result.formation?.stage,
                            identity: result.formation?.accepted?.identity
                        };
                    })
                ));
                identity = activation[0].identity;
                expect(activation).toEqual(clients.map(() => ({ status: 'ready', stage: 'active', identity })));
            }
            if (!identity) {
                throw new Error('The room opened without an accepted layout');
            }
            const sending = performance.now();
            const after = await sender.evaluate(
                ({ send }, layout) => send('after-wait', { waitForReady: false }, layout),
                identity
            );
            expect(after).toEqual({ status: 'sent', desired, selected: desired, roomRef });

            const receipt = pending ?? await submit();
            const completion = await receipt.evaluate(async ({ handle }) => {
                const outcome = await handle.wait({ timeoutMs: 30_000 });
                return { id: handle.msgId, status: outcome.status, state: outcome.lifecycle.state };
            });
            expect(completion).toMatchObject({ status: 'settled', state: 'acknowledged' });
            const afterWait = { senderId, data: { roomRef, marker: 'after-wait' } };
            const typed = [{
                senderId,
                target: roomRef,
                data: { roomRef, marker: 'typed' },
                id: completion.id,
                carrier: expect.stringMatching(/^(rtc|ws)$/)
            }];
            let carriers: string[][] = [];
            await expect.poll(async () => {
                const callbacks = await Promise.all(
                    [early, late].map((peer) => peer.evaluate(({ raw, typed }) => ({ raw, typed })))
                );
                carriers = callbacks.map(({ typed }) => typed.map((row) => row.carrier));
                return callbacks;
            }, { timeout: 30_000 }).toEqual([
                { raw: mode === 'match' ? [afterWait] : [initial, afterWait], typed },
                { raw: [afterWait], typed }
            ]);
            console.log(JSON.stringify({
                experiment: mode,
                identity,
                startupMs: Math.round(initialAt - started),
                firstObservedMs: Math.round(firstObserved - initialAt),
                recoveryMs: Math.round(sending - released),
                verifiedMs: Math.round(performance.now() - sending),
                first: first.status,
                after: after.status,
                completion: completion.state,
                carriers
            }));
        }
        finally {
            await Promise.all([second.close(), third.close()]);
        }
    });
}

async function verifyLayoutBarrier(
    clients: readonly Awaited<ReturnType<typeof openClient>>[],
    roster: readonly string[],
    roomRef: GroupRef
) {
    async function observe() {
        const observations = await Promise.all(clients.map((client) =>
            client.evaluate(({ sessionId, lane }) => {
                const { state, acceptedLayoutIdentity, desiredPeerIds, readyPeerIds } = lane.status().rtc;
                return { agentId: sessionId, state, acceptedLayoutIdentity, desiredPeerIds, readyPeerIds };
            })
        ));
        return computeLayoutAgreement(roster, observations);
    }
    expect((await observe()).status).toBe('incomplete');
    const released = performance.now();
    await clients[2].evaluate(({ release }) => release());
    let identity: GroupLayoutIdentity | undefined;
    await expect.poll(async () => {
        const agreement = await observe();
        identity = agreement.identity;
        return agreement.status;
    }, { timeout: 15_000 }).toBe('ready');
    if (!identity) {
        throw new Error('Layout barrier opened without a common identity');
    }
    const sending = performance.now();
    const sends = await Promise.all(
        clients.map((client) =>
            client.evaluate(({ send }, layout) => send('agreed', { waitForReady: false }, layout), identity)
        )
    );
    const ordered = roster.toSorted();
    const expected = roster.map((id) => ordered.filter((other) => other !== id));
    expect(sends).toEqual(expected.map((peers) => ({ status: 'sent', desired: peers, selected: peers, roomRef })));
    const callbacks = expected.map((peers) =>
        peers.map((senderId) => ({ senderId, data: { roomRef, marker: 'agreed' } }))
    );
    await expect.poll(async () => {
        const received = await Promise.all(clients.map((client) => client.evaluate(({ raw }) => raw)));
        return received.map((rows) =>
            rows.toSorted((left, right) => ordered.indexOf(left.senderId) - ordered.indexOf(right.senderId))
        );
    }).toEqual(callbacks);
    console.log(
        JSON.stringify({
            experiment: 'agreement',
            identity,
            recoveryMs: Math.round(sending - released),
            verifiedMs: Math.round(performance.now() - sending),
            directedSends: sends.reduce((total, row) => total + row.selected.length, 0)
        })
    );
}

async function startMatch(clients: readonly Awaited<ReturnType<typeof openClient>>[]) {
    const host = clients[0];
    const presence = await host.evaluate(async ({ rooms, roomRef }) =>
        (await rooms.waitForPresence(roomRef, { expect: { exact: 3 }, timeoutMs: 15000 })).status
    );
    expect(presence).toBe('ready');
    const principals = await Promise.all(clients.map((client) => client.evaluate(({ clientId }) => clientId)));
    async function manager() {
        const ids = await host.evaluate(async ({ formation }) => (await formation.readView()).managerPrincipalIds);
        const elected = clients[principals.indexOf(ids[0])];
        if (!elected) {
            throw new Error('Match manager is absent from the three participating clients');
        }
        return elected;
    }
    await (await manager()).evaluate(async ({ formation }) => {
        await formation.plan();
    });
    // Planning starts a new epoch, which can elect a different manager.
    await (await manager()).evaluate(async ({ formation }) => {
        const planned = await formation.waitForLayout({ role: 'planned', timeoutMs: 15000 });
        if (!planned.layout || planned.status !== 'ready') {
            throw new Error('No planned layout for match connection');
        }
        await formation.connect({ layout: planned.layout.identity });
    });
}

async function openClient({ page, user, roomRef, action }: OpenClientInput) {
    await page.goto(pageUrl);
    return page.evaluateHandle(async ({ modules, roomRef, action, apiBaseUrl, username, password }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(
            modules + 'shared-web/browser/rallar.ts'
        );
        const { readALTargetGroupRef }: typeof import('@shared/al-contracts/al-contract.ts') = await import(
            modules + 'shared/al-contracts/al-contract.ts'
        );
        const { AL_DELIVERY_ADMITTED_STATES, isALDeliveryAdmitted }:
            typeof import('@shared/alm/delivery/al-delivery-lifecycle.ts') = await import(
                modules + 'shared/alm/delivery/al-delivery-lifecycle.ts'
            );
        const { isSameGroupLayoutIdentity }: typeof import('@shared/api/group-lifecycle/group-layout-identity.ts') =
            await import(
                modules + 'shared/api/group-lifecycle/group-layout-identity.ts'
            );
        const gate = Promise.withResolvers<void>();
        let holding = false;
        const apply = RTCPeerConnection.prototype.setRemoteDescription;
        if (action === 'hold') {
            RTCPeerConnection.prototype.setRemoteDescription = async function (description) {
                const setDescription: (description: RTCSessionDescriptionInit) => Promise<void> = apply.bind(this);
                holding = true;
                await gate.promise;
                return setDescription(description);
            };
        }
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId });
        const { clientId } = await rallar.auth.login({ username, password });
        await rallar.connect();
        const sessionId = rallar.session()?.sessionId;
        if (!sessionId) {
            throw new Error('Room probe has no connected session.');
        }
        const raw: { senderId: string; data: Probe; }[] = [];
        const typed: { id: string; senderId: string; target: GroupRef | undefined; data: Probe; carrier: string; }[] =
            [];
        const lane = rallar.realtime.room<Probe>({ roomRef, laneId: 'realtime' });
        lane.on(({ data, peerId }) => {
            raw.push({ senderId: peerId, data });
        });
        const notes = rallar.messages.room<Probe>({
            roomRef,
            topicId: 'room.readiness',
            typeId: 'notice',
            purpose: 'notification',
            access: 'members'
        });
        function receive(data: Probe, message: RallarMessage<Probe>) {
            typed.push({
                id: message.raw.id.msgId,
                target: readALTargetGroupRef(message.raw),
                senderId: message.senderId,
                data,
                carrier: message.transport
            });
        }
        notes.onRtc(receive);
        notes.onWs(receive);
        if (action === 'optimistic' || action === 'match') {
            await rallar.rooms.createAndSwitch({
                ...roomRef,
                displayName: 'Delivery',
                joinMode: 'open',
                ...(action === 'match' ? { lifecyclePolicy: { preset: 'match' as const } } : {})
            });
        }
        else {
            await rallar.rooms.join(roomRef);
        }
        function requireLayout(expected: GroupLayoutIdentity, observed: GroupLayoutIdentity | undefined) {
            if (!observed || !isSameGroupLayoutIdentity(expected, observed)) {
                throw new Error('Accepted layout changed during the room send');
            }
        }
        return {
            raw,
            typed,
            sessionId,
            clientId,
            rooms: rallar.rooms,
            roomRef,
            formation: rallar.rooms.formation(roomRef),
            lane,
            async send(marker: string, options: { waitForReady?: boolean; }, identity?: GroupLayoutIdentity) {
                // The returned transport status is sampled after dispatch. Bracket the public call.
                if (identity) {
                    requireLayout(identity, lane.status().rtc.acceptedLayoutIdentity);
                }
                const result = await lane.send({ roomRef, marker }, options);
                if (identity) {
                    requireLayout(identity, result.transportStatus?.rtc.acceptedLayoutIdentity);
                }
                return {
                    status: result.status,
                    desired: [...result.desiredPeerIds].sort(),
                    selected: [...result.peerIds].sort(),
                    roomRef: result.roomRef
                };
            },
            async submit() {
                const handle = await notes.send({ roomRef, marker: 'typed' });
                const outcome = await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES, timeoutMs: 10_000 });
                const admitted = outcome.status === 'settled' && isALDeliveryAdmitted(outcome.lifecycle);
                return { admitted, handle, ready: lane.status().rtc.readyPeerIds };
            },
            holding: () => holding,
            release() {
                RTCPeerConnection.prototype.setRemoteDescription = apply;
                gate.resolve();
            }
        };
    }, { modules, roomRef, action, apiBaseUrl: config.apiBaseUrl, username: user.username, password: user.password });
}
