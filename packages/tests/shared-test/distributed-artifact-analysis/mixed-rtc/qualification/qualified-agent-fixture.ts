import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';

export function createQualifiedAgent(agentId: string, targets: number) {
    const acceptedLayoutIdentity: GroupLayoutIdentity = { groupRevision: 37, presenceRevision: 7, version: 8, state: 'active' };
    return {
        agentId,
        targets,
        noPeers: false,
        withoutResult: 0,
        notSent: 0,
        sentWithoutReceipt: 0,
        formation: { status: 'unknown' as const },
        selectedResults: targets,
        selection: {
            status: 'observed' as const,
            room: {
                source: 'room-ready' as const,
                state: 'open' as const,
                desiredPeers: targets,
                readyPeers: targets,
                readiness: 'fully-ready' as const,
                acceptedLayoutIdentity
            },
            omissions: { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: 0 }
        }
    };
}
