import {
    describe,
    expect,
    it
} from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALUnicastMessage,
    newALUntargetedMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import {
    normalizeALQosPolicy,
    planALMessageHandling,
    resolveALOutboundStoreDurability,
    resolveALQosNormalizationInput,
    shouldAwaitALRoute,
    shouldPersistInbox,
    type ALMessagePlanningContext,
    type ALQosInputProvider,
    type ALQosNormalizationInput
} from '@shared/al-contracts/al-policy.ts';
import type { ALOrderingObservation } from '@shared/al-contracts/al-runtime.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

describe('AL QoS policy', () => {
    it('requires resynchronization without delivery, forwarding, ACKs or sequence repair', () => {
        const msg = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', contextId: 'room', resourceId: 'state' },
            groupRef: groupRef('room'),
            typeId: 'chat.v1',
            resource: {},
            options: {
                reliability: 'at-least-once',
                ack: 'receiver'
            }
        });
        Object.freeze(msg.id);
        Object.freeze(msg.route);
        Object.freeze(msg.payload);
        Object.freeze(msg.delivery);
        Object.freeze(msg.targets);
        Object.freeze(msg);
        const orderingObservation = Object.freeze({ status: 'resync-required' as const, missingRanges: Object.freeze([]), releasableSeqs: Object.freeze([]) });
        const context = Object.freeze({
            nowMs: msg.id.ts,
            selfPeerId: 'self',
            fromPeerId: 'sender',
            groupMemberPeerIds: Object.freeze(['sender', 'self', 'next']),
            connectedPeerIds: Object.freeze(['sender', 'next']),
            overlayNeighborPeerIds: Object.freeze(['next']),
            orderingObservation
        });
        const plan = planALMessageHandling(msg, context);
        expect(plan.dropReason).toBe('resync-required');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding.enabled).toBe(false);
        expect(plan.ack.enabled).toBe(false);
        expect(plan.repair.enabled).toBe(false);
        expect(plan.nack).toEqual({ enabled: true, toPeerId: 'sender', reason: 'resync-required', missingRanges: [] });
        expect(planALMessageHandling(msg, context)).toEqual(plan);
    });

    it('normalizes frozen policy facts deterministically without changing requests or defaults', () => {
        const message: ALMessage = Object.freeze({
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'chat', contextId: 'room', resourceId: 'message' },
                toPeerId: 'receiver',
                typeId: 'chat.v1',
                resource: {}
            }),
            qos: Object.freeze({
                ack: Object.freeze({ algo: 'subtree' as const, opts: Object.freeze({ timeoutMs: 90_000 }) }),
                durability: Object.freeze({ algo: 'local-inbox' as const }),
                ownership: Object.freeze({ algo: 'exclusive' as const }),
                fanout: Object.freeze({ algo: 'limit' as const, opts: Object.freeze({ limit: 12 }) })
            })
        });
        const input: ALQosNormalizationInput = Object.freeze({
            defaults: Object.freeze({ congestion: Object.freeze({ algo: 'defer' as const, opts: Object.freeze({ priority: 4 }) }) }),
            capabilities: Object.freeze({ supportedAck: Object.freeze(['none', 'hop'] as const), maxAckTimeoutMs: 500, maxFanout: 5 }),
            authorization: Object.freeze({ maxDurability: 'local-outbox' as const, allowedOwnerships: Object.freeze(['shared'] as const) }),
            live: Object.freeze({ connectedNeighborCount: 2 })
        });
        const before = structuredClone({ message, input });
        const normalized = normalizeALQosPolicy(message, input);
        expect(normalized.effective.ack).toEqual({ algo: 'none', opts: { timeoutMs: 500 } });
        expect(normalized.effective.durability.algo).toBe('local-outbox');
        expect(normalized.effective.ownership.algo).toBe('shared');
        expect(normalized.effective.fanout.opts.limit).toBe(2);
        expect(normalized.effective.congestion).toEqual({ algo: 'defer', opts: { priority: 4 } });
        expect(normalized.unmetRequirements).toEqual([]);
        expect(normalizeALQosPolicy(message, input)).toEqual(normalized);
        expect({ message, input }).toEqual(before);
    });

    it('does not emit a resync NACK without an upstream peer or after expiry', () => {
        const message = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', contextId: 'room', resourceId: 'message' },
            toPeerId: 'self',
            typeId: 'chat.v1',
            resource: {},
            options: { ttlMs: 1 }
        });
        const context: ALMessagePlanningContext = {
            nowMs: message.id.ts,
            selfPeerId: 'self',
            orderingObservation: { status: 'resync-required', missingRanges: [], releasableSeqs: [] }
        };
        const originating = planALMessageHandling(message, context);
        expect(originating.dropReason).toBe('resync-required');
        expect(originating.nack.enabled).toBe(false);
        expect(originating.repair.enabled).toBe(false);
        const expired = planALMessageHandling(message, { ...context, fromPeerId: 'sender', nowMs: message.id.ts + 2 });
        expect(expired.nack.reason).toBe('expired');
        expect(expired.nack.missingRanges).toEqual([]);
        expect(expired.ack.enabled).toBe(false);
    });

    it('applies ttlMs to untargeted and unicast builders only when requested', () => {
        const ttlOptions = { ttlMs: 15_000 };

        const untargeted = newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-ttl',
                route: {
                    topicId: 'rtt',
                    resourceId: '1',
                    contextId: 'peer-a:peer-b'
                },
                typeId: 'rtt.v1',
                resource: { rttMs: 12 },
                options: ttlOptions
            }
        );
        const unicast = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-ttl',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-1',
                    contextId: 'room-1'
                },
                toPeerId: 'peer-b',
                typeId: 'chat.v1',
                resource: { text: 'hi' },
                options: ttlOptions
            }
        );
        const noTtl = newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-ttl',
                route: {
                    topicId: 'rtt',
                    resourceId: '2',
                    contextId: 'peer-a:peer-b'
                },
                typeId: 'rtt.v1',
                resource: { rttMs: 13 }
            }
        );

        expect(untargeted.constraints?.expiresAtMs).toBe(untargeted.id.ts + ttlOptions.ttlMs);
        expect(unicast.constraints?.expiresAtMs).toBe(unicast.id.ts + ttlOptions.ttlMs);
        expect(noTtl.constraints).toBeUndefined();
    });

    it('normalizes requested policy against local caps and authz', () => {
        const msg = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-1',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                },
                options: {
                    ttlHops: 12,
                    reliability: 'at-least-once',
                    ack: 'all-logical-recipients',
                    fanoutLimit: 9,
                    qos: {
                        forwarding: {
                            algo: 'target',
                            opts: {
                                overlayId: 'group-1'
                            }
                        },
                        repair: {
                            algo: 'retransmit',
                            opts: {
                                maxRepairs: 3
                            }
                        },
                        ack: {
                            algo: 'subtree',
                            opts: {
                                timeoutMs: 60_000
                            }
                        },
                        fanout: {
                            algo: 'limit',
                            opts: {
                                limit: 12
                            }
                        },
                        retry: {
                            algo: 'exp-backoff',
                            opts: {
                                maxAttempts: 12
                            }
                        },
                        durability: {
                            algo: 'local-inbox'
                        }
                    }
                }
            }
        );

        const result = normalizeALQosPolicy(
            msg,
            {
                capabilities: {
                    supportedAck: ['none', 'hop'],
                    supportedRepair: ['none'],
                    supportedForwarding: ['target'],
                    supportedDurability: ['volatile', 'local-outbox', 'local-inbox'],
                    maxTtlHops: 4,
                    maxFanout: 3,
                    maxRetryAttempts: 5,
                    maxAckTimeoutMs: 2_500
                },
                authorization: {
                    maxDurability: 'local-inbox'
                },
                live: {
                    hasAlternateRoute: false,
                    connectedNeighborCount: 2
                }
            }
        );

        expect(result.effective.forwarding.algo).toBe('target');
        expect(result.effective.ack.algo).toBe('hop');
        expect(result.effective.repair.algo).toBe('none');
        expect(result.effective.expiry.opts.ttlHops).toBe(4);
        expect(result.effective.fanout.opts.limit).toBe(2);
        expect(result.effective.retry.opts.maxAttempts).toBe(5);
        expect(result.effective.durability.algo).toBe('local-inbox');
        expect(result.unmetRequirements).toEqual([]);
    });

    it('plans multicast delivery, forwarding and a deferred logical receiver ack', () => {
        const msg = {
            ...newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender-2',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-2',
                        contextId: 'group-1'
                    },
                    groupRef: groupRef('group-1'),
                    typeId: 'chat.message.v1',
                    resource: {
                        text: 'group hello'
                    },
                    options: {
                        ttlHops: 2,
                        reliability: 'at-least-once',
                        ack: 'all-logical-recipients',
                        qos: {
                            forwarding: {
                                algo: 'target',
                                opts: {
                                    overlayId: 'group-1'
                                }
                            },
                            fanout: {
                                algo: 'limit',
                                opts: {
                                    limit: 1
                                }
                            },
                            durability: {
                                algo: 'local-inbox'
                            }
                        }
                    }
                }
            ),
            diagnostics: {
                visitedPeerIds: ['peer-visited']
            }
        };

        const plan = planALMessageHandling(
            msg,
            {
                nowMs: 0,
                selfPeerId: 'self',
                fromPeerId: 'peer-1',
                connectedPeerIds: ['peer-1', 'peer-2', 'peer-visited'],
                groupMemberPeerIds: ['self', 'peer-1', 'peer-2', 'peer-visited'],
                overlayNeighborPeerIds: ['peer-1', 'peer-2', 'peer-visited', 'self']
            }
        );

        expect(plan.dropReason).toBeUndefined();
        expect(plan.localDelivery.enabled).toBe(true);
        expect(plan.localDelivery.persist).toBe(true);
        expect(plan.forwarding.enabled).toBe(true);
        expect(plan.forwarding.nextHopPeerIds).toEqual(['peer-2']);
        expect(plan.forwarding.persist).toBe(true);
        expect(plan.ack.enabled).toBe(true);
        expect(plan.ack.algo).toBe('receiver');
        expect(plan.ack.toPeerId).toBe('peer-1');
        expect(plan.ack.deferred).toBe(true);
        expect(plan.repair.enabled).toBe(false);

        // A leaf has no downstream recipient to wait for, so its receiver ack is immediate.
        const leaf = planALMessageHandling(msg, {
            nowMs: 0,
            selfPeerId: 'self',
            fromPeerId: 'peer-1',
            groupMemberPeerIds: ['self', 'peer-1']
        });
        expect(leaf.forwarding.enabled).toBe(false);
        expect(leaf.ack).toMatchObject({ enabled: true, algo: 'receiver', deferred: false });
    });

    it.each([
        { label: 'a star recipient whose siblings the sender already addressed', neighbours: ['a', 'c'], repairs: false },
        { label: 'a leaf with no neighbour but its sender', neighbours: ['a'], repairs: false },
        { label: 'a relay whose owned child it cannot reach', neighbours: ['a', 'c', 'd'], repairs: true }
    ])('asks its sender to retransmit only as $label: $repairs', ({ neighbours, repairs }) => {
        const msg = {
            ...newALMulticastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'chat', resourceId: 'owned', contextId: 'group-1' },
                groupRef: groupRef('group-1'),
                typeId: 'chat.v1',
                resource: {},
                options: {
                    reliability: 'at-least-once',
                    ack: 'all-logical-recipients',
                    qos: { repair: { algo: 'retransmit' } }
                }
            }),
            diagnostics: { visitedPeerIds: ['a', 'b', 'c'] }
        };

        const plan = planALMessageHandling(msg, {
            nowMs: 0,
            selfPeerId: 'b',
            fromPeerId: 'a',
            connectedPeerIds: ['a', 'c'],
            groupMemberPeerIds: ['a', 'b', 'c', 'd'],
            overlayNeighborPeerIds: neighbours
        });

        // The retry of a counted recipient is the decision of the origin, never of a peer that owns no child.
        expect(plan.forwarding.enabled).toBe(false);
        expect(plan.repair.enabled).toBe(repairs);
    });

    it('gives an at-least-once multicast four repairs, from its request and, when its request names none, from the default policy', () => {
        const route = { topicId: 'chat', resourceId: 'msg-repairs', contextId: 'group-1' };
        const requested = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route,
            groupRef: groupRef('group-1'),
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                reliability: 'at-least-once'
            }
        });
        const defaulted = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route,
            groupRef: groupRef('group-1'),
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                qos: { delivery: { algo: 'at-least-once' }, repair: { algo: 'retransmit' } }
            }
        });

        expect(normalizeALQosPolicy(requested).requested.repair).toEqual({ algo: 'retransmit', opts: { maxRepairs: 4 } });
        expect(normalizeALQosPolicy(requested).effective.repair).toEqual({ algo: 'retransmit', opts: { maxRepairs: 4 } });
        expect(normalizeALQosPolicy(defaulted).effective.repair).toEqual({ algo: 'retransmit', opts: { maxRepairs: 4 } });
    });

    it('never asks for a retransmit as the addressee of a unicast', () => {
        const msg = {
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'tasks', resourceId: 'job', contextId: 'queue' },
                toPeerId: 'b',
                typeId: 'tasks.v1',
                resource: {},
                options: {
                    qos: { repair: { algo: 'retransmit' } }
                }
            }),
            forwarding: { nextHopPeerIds: ['b'] }
        };

        const plan = planALMessageHandling(msg, { nowMs: 0, selfPeerId: 'b', fromPeerId: 'a', connectedPeerIds: ['a'] });

        expect(plan.localDelivery.enabled).toBe(true);
        expect(plan.repair.enabled).toBe(false);
    });

    it('drops duplicate messages before delivery or forwarding', () => {
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-3',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-3',
                    contextId: 'conversation-1'
                },
                toPeerId: 'self',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'private hello'
                }
            }
        );

        const plan = planALMessageHandling(
            msg,
            {
                nowMs: 0,
                selfPeerId: 'self',
                dedupSeen: true
            }
        );

        expect(plan.dropReason).toContain('Duplicate message');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding.enabled).toBe(false);
        expect(plan.ack.enabled).toBe(false);
    });

    it('drops an exclusive message on a resource another session holds and NACKs the sender held-by-other', () => {
        const plan = planALMessageHandling(roomBroadcast('exclusive'), {
            nowMs: 0,
            selfPeerId: 'server',
            fromPeerId: 'claimant-b',
            claimHolderPeerId: 'claimant-a'
        });

        expect(plan.dropReasonCode).toBe('held-by-other');
        expect(plan.dropReason).toBe('Exclusive resource is held by another session');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding.enabled).toBe(false);
        expect(plan.ack.enabled).toBe(false);
        expect(plan.nack).toEqual({ enabled: true, toPeerId: 'claimant-b', reason: 'held-by-other', missingRanges: [] });
    });

    it.each(
        [
            { ownership: 'exclusive', claimHolderPeerId: 'claimant-b', name: 'the holder\'s own exclusive re-send' },
            { ownership: 'shared', claimHolderPeerId: 'claimant-a', name: 'a shared send on a held resource' },
            { ownership: 'exclusive', claimHolderPeerId: undefined, name: 'an exclusive send on a free resource' }
        ] as const
    )('admits $name', ({ ownership, claimHolderPeerId }) => {
        const plan = planALMessageHandling(roomBroadcast(ownership), {
            nowMs: 0,
            selfPeerId: 'server',
            fromPeerId: 'claimant-b',
            claimHolderPeerId
        });

        expect(plan.dropReasonCode).toBeUndefined();
        expect(plan.nack.enabled).toBe(false);
    });

    it('keeps semantic dedup sender-scoped by default', () => {
        const first = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-semantic-1',
                route: {
                    topicId: 'presence',
                    resourceId: 'state',
                    contextId: 'room-1'
                },
                toPeerId: 'self',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'first sender'
                },
                options: {
                    qos: {
                        dedup: {
                            algo: 'semantic-key'
                        }
                    }
                }
            }
        );
        const second = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-semantic-2',
                route: {
                    topicId: 'presence',
                    resourceId: 'state',
                    contextId: 'room-1'
                },
                toPeerId: 'self',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'second sender'
                },
                options: {
                    qos: {
                        dedup: {
                            algo: 'semantic-key'
                        }
                    }
                }
            }
        );

        const firstPlan = planALMessageHandling(
            first,
            {
                nowMs: 0,
                selfPeerId: 'self',
                dedupSeen: false
            }
        );

        const secondPlan = planALMessageHandling(
            second,
            {
                nowMs: 0,
                selfPeerId: 'self',
                dedupSeen: false
            }
        );

        expect(secondPlan.dropReason).toBeUndefined();
        expect(secondPlan.dedupKey).not.toBe(firstPlan.dedupKey);
    });

    it('keeps default supersedence keys sender-scoped', () => {
        const first = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-supersedence-1',
                route: {
                    topicId: 'presence',
                    resourceId: 'state',
                    contextId: 'room-1'
                },
                toPeerId: 'self',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'first sender'
                },
                options: {
                    qos: {
                        supersedence: {
                            algo: 'latest-wins'
                        }
                    }
                }
            }
        );
        const second = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-supersedence-2',
                route: {
                    topicId: 'presence',
                    resourceId: 'state',
                    contextId: 'room-1'
                },
                toPeerId: 'self',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'second sender'
                },
                options: {
                    qos: {
                        supersedence: {
                            algo: 'latest-wins'
                        }
                    }
                }
            }
        );

        const firstPlan = planALMessageHandling(
            first,
            {
                nowMs: 0,
                selfPeerId: 'self',
                supersedenceObservation: { status: 'current' }
            }
        );

        const secondPlan = planALMessageHandling(
            second,
            {
                nowMs: 0,
                selfPeerId: 'self',
                supersedenceObservation: { status: 'current' }
            }
        );

        expect(secondPlan.dropReason).toBeUndefined();
        expect(secondPlan.supersedence.status).toBe('current');
        expect(secondPlan.supersedence.key).not.toBe(firstPlan.supersedence.key);
    });

    it('defers local delivery for an observed small gap while preserving forward progress', () => {
        const second = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-4',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-5',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'third'
                },
                options: {
                    seq: 3,
                    reliability: 'at-least-once'
                }
            }
        );

        const plan = planALMessageHandling(
            second,
            {
                nowMs: 0,
                selfPeerId: 'self',
                fromPeerId: 'peer-1',
                connectedPeerIds: ['peer-1', 'peer-2'],
                groupMemberPeerIds: ['self', 'peer-1', 'peer-2'],
                overlayNeighborPeerIds: ['peer-2'],
                orderingObservation: { status: 'gap', missingRanges: [{ from: 2, to: 2 }], releasableSeqs: [] }
            }
        );

        expect(plan.dropReason).toBeUndefined();
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.localDelivery.deferred).toBe(true);
        expect(plan.nack.enabled).toBe(true);
        expect(plan.nack.missingRanges).toEqual([{ from: 2, to: 2 }]);
        expect(plan.orderingRuntime.status).toBe('gap');
        expect(plan.forwarding.enabled).toBe(true);
    });

    it('resolves topic defaults, authz and live state from a qos provider', () => {
        const msg = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-6',
                route: {
                    topicId: 'alerts',
                    resourceId: 'alert-1',
                    contextId: 'room-1'
                },
                scope: 'all',
                typeId: 'alerts.notice.v1',
                resource: {
                    text: 'system maintenance'
                }
            }
        );

        const provider: ALQosInputProvider = {
            defaultsForMessage: () => ({
                congestion: {
                    algo: 'reject',
                    opts: {
                        priority: 1
                    }
                }
            }),
            liveForMessage: () => ({
                overloaded: true
            })
        };

        const normalizationInput = resolveALQosNormalizationInput(
            msg,
            {
                direction: 'inbound',
                selfPeerId: 'self',
                overloaded: true
            },
            provider
        );
        const normalized = normalizeALQosPolicy(msg, normalizationInput);
        const plan = planALMessageHandling(
            msg,
            {
                nowMs: 0,
                selfPeerId: 'self',
                overloaded: true
            },
            normalizationInput
        );

        expect(normalized.effective.congestion.algo).toBe('reject');
        expect(plan.dropReason).toContain('overloaded');
    });

    it('drops superseded messages when a newer message already owns the supersedence key', () => {
        const newer = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-7',
                route: {
                    topicId: 'presence',
                    resourceId: 'state-2',
                    contextId: 'room-1'
                },
                toPeerId: 'self',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'newer'
                },
                options: {
                    qos: {
                        supersedence: {
                            algo: 'latest-wins',
                            opts: {
                                supersedenceKey: 'presence:peer-1'
                            }
                        }
                    }
                }
            }
        );
        const older = {
            ...newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender-7',
                    route: {
                        topicId: 'presence',
                        resourceId: 'state-1',
                        contextId: 'room-1'
                    },
                    toPeerId: 'self',
                    typeId: 'presence.state.v1',
                    resource: {
                        text: 'older'
                    },
                    options: {
                        qos: {
                            supersedence: {
                                algo: 'latest-wins',
                                opts: {
                                    supersedenceKey: 'presence:peer-1'
                                }
                            }
                        }
                    }
                }
            ),
            id: {
                ...newer.id,
                msgId: crypto.randomUUID(),
                ts: newer.id.ts - 1_000
            },
            audit: {
                ...newer.audit,
                createdTs: (newer.audit?.createdTs ?? newer.id.ts) - 1_000
            }
        };

        const plan = planALMessageHandling(
            older,
            {
                nowMs: 0,
                selfPeerId: 'self',
                supersedenceObservation: { status: 'superseded', latestMsgId: newer.id.msgId }
            }
        );

        expect(plan.dropReason).toContain('superseded');
        expect(plan.supersedence.status).toBe('superseded');
    });

    it('drops low-priority traffic under overload when congestion policy is drop-low', () => {
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-8',
                route: {
                    topicId: 'chat',
                    resourceId: 'typing-1',
                    contextId: 'room-1'
                },
                toPeerId: 'self',
                typeId: 'chat.typing.v1',
                resource: {
                    text: 'typing'
                }
            }
        );

        const plan = planALMessageHandling(
            msg,
            {
                nowMs: 0,
                selfPeerId: 'self',
                fromPeerId: 'sender-8',
                overloaded: true
            }
        );

        expect(plan.dropReason).toContain('drops low-priority');
        expect(plan.congestion.action).toBe('drop-low');
        expect(plan.nack.enabled).toBe(true);
        expect(plan.nack.reason).toBe('overloaded');
    });
});

function roomBroadcast(ownership: 'shared' | 'exclusive'): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'claimant-b',
            route: { topicId: 'arena.intent', contextId: 'room', resourceId: 'pickup-1' },
            scope: 'room',
            typeId: 'pickup-intent.v1',
            resource: {},
            options: { groupRef: groupRef('room'), ownership, ttlMs: 30_000 }
        }
    );
}

function groupRef(groupId: string) {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}

describe('a frozen copy below the recipient\'s position', () => {
    const below = toALFrozenMulticastMessage(
        newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'chat', contextId: 'room', resourceId: 'below' },
            groupRef: groupRef('room'),
            typeId: 'chat.v1',
            resource: {},
            options: {
                reliability: 'at-least-once',
                ack: 'receiver',
                orderingKey: 'chat',
                seq: 3
            }
        }),
        { recipientPeerIds: ['self'], snapshotVersion: 1 }
    );
    const stale = { status: 'stale', seq: 3, expectedSeq: 6, lastContiguousSeq: 5, missingRanges: [], releasableSeqs: [] } as const;

    function planBelow(orderingObservation: ALOrderingObservation) {
        return planALMessageHandling(below, {
            nowMs: below.id.ts,
            selfPeerId: 'self',
            fromPeerId: 'sender',
            groupMemberPeerIds: ['sender', 'self'],
            connectedPeerIds: ['sender'],
            overlayNeighborPeerIds: [],
            orderingObservation
        });
    }

    it('is answered before-entry when the copy is recorded: its track is one the recipient entered', () => {
        const plan = planBelow({ ...stale, priorSeq: 0 });

        expect(plan.dropReasonCode).toBe('ordering-rejected');
        expect(plan.nack).toEqual({ enabled: true, toPeerId: 'sender', reason: 'before-entry', missingRanges: [] });
    });

    it('is dropped with no NACK when no authority recorded the copy, as before recorded tracks', () => {
        const plan = planBelow(stale);

        expect(plan.dropReasonCode).toBe('ordering-rejected');
        expect(plan.nack).toEqual({ enabled: false, missingRanges: [] });
    });
});

describe('durability decoupled from retry (S3a)', () => {
    const route = { topicId: 'chat', resourceId: 'decoupled', contextId: 'room' };
    const room = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

    it('normalizes an at-least-once message that requests no durability to volatile, still retrying and waiting for a route', () => {
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            groupRef: room,
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                reliability: 'at-least-once',
                ack: 'receiver'
            }
        });

        const { effective } = normalizeALQosPolicy(message);

        expect(effective.durability.algo).toBe('volatile');
        expect(effective.retry.algo).toBe('exp-backoff');
        expect(resolveALOutboundStoreDurability(effective.durability.algo)).toBe('volatile');
        expect(shouldAwaitALRoute(effective)).toBe(true);
    });

    it.each([
        { algo: 'volatile' as const, outbox: 'volatile', inbox: false },
        { algo: 'local-checkpoint' as const, outbox: 'checkpoint', inbox: false },
        { algo: 'local-outbox' as const, outbox: 'durable', inbox: false },
        { algo: 'local-inbox' as const, outbox: 'durable', inbox: true }
    ])('honours a requested $algo: outbox lane $outbox, inbox $inbox', ({ algo, outbox, inbox }) => {
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            groupRef: room,
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                reliability: 'at-least-once',
                qos: { durability: { algo } }
            }
        });

        const { effective } = normalizeALQosPolicy(message);

        expect(effective.durability.algo).toBe(algo);
        expect(resolveALOutboundStoreDurability(effective.durability.algo)).toBe(outbox);
        expect(shouldPersistInbox(effective)).toBe(inbox);
    });

    it('lets a best-effort checkpointed message wait for a route and forwards it as kept beyond memory', () => {
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            groupRef: room,
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                qos: { durability: { algo: 'local-checkpoint' } }
            }
        });
        const { effective } = normalizeALQosPolicy(message);

        const plan = planALMessageHandling(message, {
            nowMs: message.id.ts,
            selfPeerId: 'self',
            groupMemberPeerIds: ['self', 'peer'],
            overlayNeighborPeerIds: ['peer'],
            connectedPeerIds: ['peer']
        });

        expect(shouldAwaitALRoute(effective)).toBe(true);
        expect(plan.forwarding.persist).toBe(true);
        expect(plan.localDelivery.persist).toBe(false);
    });

    it.each([
        { requested: 'local-outbox' as const, maxDurability: 'local-checkpoint' as const, effective: 'local-checkpoint' },
        { requested: 'local-checkpoint' as const, maxDurability: 'volatile' as const, effective: 'volatile' },
        { requested: 'local-checkpoint' as const, maxDurability: 'local-outbox' as const, effective: 'local-checkpoint' }
    ])('ranks local-checkpoint between volatile and local-outbox: $requested under $maxDurability is $effective', (
        { requested, maxDurability, effective }
    ) => {
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            groupRef: room,
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                qos: { durability: { algo: requested } }
            }
        });

        const normalized = normalizeALQosPolicy(message, { authorization: { maxDurability } });

        expect(normalized.effective.durability.algo).toBe(effective);
    });

    it('lets a best-effort volatile message be refused for lacking a route', () => {
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            groupRef: room,
            typeId: 'chat.typing.v1',
            resource: {}
        });

        expect(shouldAwaitALRoute(normalizeALQosPolicy(message).effective)).toBe(false);
    });
});

describe('the congestion policy on a live cause', () => {
    const route = { topicId: 'chat', resourceId: 'congested', contextId: 'room' };

    function originate(options: Parameters<typeof newALUnicastMessage>[0]['options'] = {}): ALMessage {
        return newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route,
            toPeerId: 'peer',
            typeId: 'chat.message.v1',
            resource: {},
            options
        });
    }

    function planOrigination(
        message: ALMessage,
        live: Pick<ALMessagePlanningContext, 'overloaded' | 'backpressured'>
    ) {
        return planALMessageHandling(message, { nowMs: message.id.ts, selfPeerId: 'self', ...live });
    }

    it('drops a best-effort origination as congested when its carrier reads backpressure', () => {
        const plan = planOrigination(originate(), { backpressured: true });

        expect(plan.dropReasonCode).toBe('congested');
        expect(plan.dropReason).toBe('Carrier backpressure dropped the send');
        expect(plan.congestion).toEqual({ overloaded: false, action: 'drop-low', priority: 0, cause: 'backpressured' });
        expect(plan.nack.enabled).toBe(false);
    });

    it('lets an at-least-once origination through backpressure under the default policy', () => {
        const plan = planOrigination(originate({ reliability: 'at-least-once', ack: 'receiver' }), {
            backpressured: true
        });

        expect(plan.dropReasonCode).toBeUndefined();
        expect(plan.congestion).toEqual({ overloaded: false, action: 'drop-low', priority: 5, cause: 'backpressured' });
    });

    it('refuses an origination of any priority as congested under the reject policy', () => {
        const message = originate({ qos: { congestion: { algo: 'reject', opts: { priority: 9 } } } });

        const plan = planOrigination(message, { backpressured: true });

        expect(plan.dropReasonCode).toBe('congested');
        expect(plan.congestion).toEqual({ overloaded: false, action: 'reject', priority: 9, cause: 'backpressured' });
    });

    it('drops nothing at planning under the defer policy, which leaves the wait to submission', () => {
        const message = originate({ qos: { congestion: { algo: 'defer', opts: { priority: 0 } } } });

        const plan = planOrigination(message, { backpressured: true });

        expect(plan.dropReasonCode).toBeUndefined();
        expect(plan.congestion).toEqual({ overloaded: false, action: 'defer', priority: 0, cause: 'backpressured' });
    });

    it('names the overloaded cause when the session bound and the carrier backpressure both hold', () => {
        const plan = planOrigination(originate(), { overloaded: true, backpressured: true });

        expect(plan.dropReasonCode).toBe('overloaded');
        expect(plan.congestion).toEqual({ overloaded: true, action: 'drop-low', priority: 0, cause: 'overloaded' });
    });

    it('reads backpressure from the live input when the planning context names none', () => {
        const message = originate();

        const plan = planALMessageHandling(message, { nowMs: message.id.ts, selfPeerId: 'self' }, {
            live: { backpressured: true }
        });

        expect(plan.dropReasonCode).toBe('congested');
    });

    it('names no cause and takes no action when neither input holds', () => {
        const plan = planOrigination(originate(), { overloaded: false, backpressured: false });

        expect(plan.dropReasonCode).toBeUndefined();
        expect(plan.congestion).toStrictEqual({ overloaded: false, action: 'none', priority: 0, cause: undefined });
    });
});

describe('the plan at a message deadline', () => {
    const message: ALMessage = Object.freeze({
        id: Object.freeze({ v: 4, msgId: 'deadline-message', senderId: 'sender', ts: 1_000, traceId: 'trace-al-message-expiry' }),
        route: Object.freeze({ topicId: 'chat', contextId: 'room', resourceId: 'message' }),
        payload: Object.freeze({ typeId: 'chat.v1', resource: '{}' }),
        delivery: Object.freeze({ reliability: 'at-least-once', ack: 'receiver' })
    });

    it.each([
        { nowMs: 1_999, expired: false },
        { nowMs: 2_000, expired: true },
        { nowMs: 2_001, expired: true }
    ])('stops delivery and ACK obligations at the deadline: $nowMs', ({ nowMs, expired }) => {
        const msg: ALMessage = { ...message, constraints: { expiresAtMs: 2_000 } };
        const plan = planALMessageHandling(msg, { nowMs, selfPeerId: 'self', fromPeerId: 'sender' });

        expect(plan.dropReason).toBe(expired ? 'Message expired or is too stale' : undefined);
        expect(plan.localDelivery.enabled).toBe(!expired);
        expect(plan.ack.enabled).toBe(!expired);
        expect(plan.forwarding.enabled).toBe(false);
        expect(plan.repair.enabled).toBe(false);
        expect(plan.nack.reason).toBe(expired ? 'expired' : undefined);
    });

    it('applies an earlier normalized policy deadline before delivery or forwarding', () => {
        const msg: ALMessage = {
            ...message,
            targets: { mode: 'broadcast', scope: 'all' },
            constraints: { expiresAtMs: 10_000 },
            qos: { expiry: { algo: 'expires-at', opts: { expiresAtMs: 2_000 } } }
        };
        const context = { nowMs: 2_000, selfPeerId: 'self', fromPeerId: 'sender', overlayNeighborPeerIds: ['next'] };

        expect(planALMessageHandling(msg, { ...context, nowMs: 1_999 }).forwarding.enabled).toBe(true);
        const plan = planALMessageHandling(msg, context);
        expect(plan.dropReason).toBe('Message expired or is too stale');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.forwarding.enabled).toBe(false);
        expect(plan.ack.enabled).toBe(false);
        expect(plan.repair.enabled).toBe(false);
    });

    it.each([
        { messageHops: 0, policyHops: 5 },
        { messageHops: 5, policyHops: 0 },
        { messageHops: undefined, policyHops: 0 }
    ])('drops delivery and ACKs when either applicable hop budget is exhausted: $messageHops / $policyHops', ({ messageHops, policyHops }) => {
        const msg: ALMessage = {
            ...message,
            constraints: { ttlHops: messageHops, expiresAtMs: 10_000 },
            qos: { expiry: { algo: 'ttl-only', opts: { ttlHops: policyHops } } }
        };
        const plan = planALMessageHandling(msg, { nowMs: 1_000, selfPeerId: 'self', fromPeerId: 'sender' });

        expect(plan.dropReason).toBe('Message expired or is too stale');
        expect(plan.localDelivery.enabled).toBe(false);
        expect(plan.ack.enabled).toBe(false);
    });
});

describe('random-k fanout', () => {
    const MESSAGE_COUNT = 2_000;

    /** How many of `MESSAGE_COUNT` messages each neighbour is chosen for under a limit of one, in neighbour order. */
    function countChosen(neighbourPeerIds: readonly string[]): readonly number[] {
        const chosenPeerIds = Array.from({ length: MESSAGE_COUNT }, (_, index) => {
            const msg = newALMulticastMessage({
                createdAtEpochMs: 1_000,
                senderId: 'self',
                route: { topicId: 'position', contextId: 'room', resourceId: 'frame' },
                groupRef: groupRef('room'),
                typeId: 'position.v1',
                resource: {},
                options: { qos: { fanout: { algo: 'random-k', opts: { limit: 1 } } } }
            });
            return planALMessageHandling({ ...msg, id: { ...msg.id, msgId: toUuid(index) } }, {
                nowMs: 1_000,
                selfPeerId: 'self',
                connectedPeerIds: neighbourPeerIds,
                overlayNeighborPeerIds: neighbourPeerIds
            }).forwarding.nextHopPeerIds[0];
        });
        return neighbourPeerIds.map((peerId) => chosenPeerIds.filter((chosen) => chosen === peerId).length);
    }

    /** A fixed UUID per index, its digits drawn from a seeded generator, so the shares are the same on every run. */
    function toUuid(index: number): string {
        const random = createSeededRandom(index);
        const digits = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16)).join('');
        return [digits.slice(0, 8), digits.slice(8, 12), digits.slice(12, 16), digits.slice(16, 20), digits.slice(20)].join('-');
    }

    it.each([
        { shape: 'differ only in their last character', peerIds: ['b', 'c', 'd', 'g'] },
        { shape: 'have the same sum of characters times 31', peerIds: ['peer-Aa', 'peer-BB'] },
        { shape: 'count up', peerIds: Array.from({ length: 10 }, (_, index) => `peer-${index}`) },
        { shape: 'are UUIDs', peerIds: Array.from({ length: 4 }, (_, index) => toUuid(10_000 + index)) },
        { shape: 'are sixteen UUIDs', peerIds: Array.from({ length: 16 }, (_, index) => toUuid(20_000 + index)) }
    ])('chooses every neighbour about as often as any other when their ids $shape', ({ peerIds }) => {
        const counts = countChosen(peerIds);
        const evenShare = MESSAGE_COUNT / peerIds.length;

        expect(Math.min(...counts), counts.join(' ')).toBeGreaterThan(evenShare * 0.7);
        expect(Math.max(...counts), counts.join(' ')).toBeLessThan(evenShare * 1.3);
    });

    it('chooses the same neighbours each time it plans one message', () => {
        const peerIds = ['b', 'c', 'd', 'g'];
        expect(countChosen(peerIds)).toEqual(countChosen(peerIds));
    });
});
