import {
    createAlmScaleDiagnosticEntries,
    createAlmScaleManifestEntries
} from './hetzner/create-alm-scale-manifest-entries.ts';
import { createAuthenticationEntry } from './hetzner/create-authentication-entry.ts';
import { createRtcConvergenceEntry } from './hetzner/create-rtc-convergence-entry.ts';
import { createViewPushManifestEntry } from './hetzner/create-view-push-manifest-entry.ts';
import {
    createAlmConformance2AgentEntry,
    createAlmConformance3AgentEntry
} from './hetzner/hetzner-alm-manifest-entries.ts';
import type { HetznerDistributedManifestEntry } from './hetzner/hetzner-manifest-entry.ts';
import {
    createAllPeerTreeEntry,
    createDiagnosticRtcMessagesAllPeer50Agent30s20hzTreeEntry,
    createDiagnosticRtcMessagesPrincipal50Agent60m20hzTreeEntry,
    createLongAllPeerEntry,
    createRtcMessagesMainlineAlternativeEntries,
    createRtcMessagesMediumScaleMatrixEntries,
    createRtcMessagesPrincipal15Agent78m2hzTreeEntry,
    createRtcMessagesPrincipal50Agent30s20hzMeshEntry,
    createRtcMessagesPrincipal50Agent30s20hzTreeEntry
} from './hetzner/hetzner-multicast-manifest-entries.ts';
import {
    createCompositeEvidence2AgentEntry,
    createDiagnosticBarrierHealth2AgentEntry,
    createDiagnosticExpectedFailure1AgentEntry,
    createDiagnosticRtcRealtime2Agent20hzStressEntry,
    createGroupAssertions2AgentEntry,
    createHealth2AgentEntry,
    createProviderParity2AgentEntry,
    createRtcAbsenceWait2AgentEntry,
    createRtcRealtime2Agent5sEntry,
    createRtcRealtime3Agent15sEntry,
    createRtcRealtimeStability2Agent30s10hzEntry,
    createRtcRealtimeStability2Agent30s15hzEntry,
    createRtcRealtimeStability2Agent30s20hzEntry,
    createRtcRealtimeStability2Agent30sEntry,
    createRtcRealtimeStability2Agent5sEntry,
    createRtcSmoke2AgentEntry
} from './hetzner/hetzner-rtc-manifest-entries.ts';
import { createPublicationWorkloadManifestEntries } from './hetzner/publication-workload-manifest-entries.ts';

export function createHetznerDistributedManifestCatalog(): readonly HetznerDistributedManifestEntry[] {
    return [
        createHealth2AgentEntry(),
        createCompositeEvidence2AgentEntry(),
        createRtcSmoke2AgentEntry(),
        createProviderParity2AgentEntry(),
        createRtcRealtimeStability2Agent5sEntry(),
        createRtcRealtime2Agent5sEntry(),
        createRtcRealtimeStability2Agent30sEntry(),
        createRtcRealtimeStability2Agent30s10hzEntry(),
        createRtcRealtimeStability2Agent30s15hzEntry(),
        createRtcRealtimeStability2Agent30s20hzEntry(),
        createRtcRealtime3Agent15sEntry(),
        createRtcMessagesPrincipal50Agent30s20hzTreeEntry(),
        createRtcMessagesPrincipal50Agent30s20hzMeshEntry(),
        createAllPeerTreeEntry(50),
        ...createRtcMessagesMainlineAlternativeEntries(),
        createRtcAbsenceWait2AgentEntry(),
        createGroupAssertions2AgentEntry(),
        createAlmConformance2AgentEntry(),
        ...createAlmScaleManifestEntries(),
        createAlmConformance3AgentEntry(),
        createRtcMessagesPrincipal15Agent78m2hzTreeEntry(),
        createViewPushManifestEntry(),
        ...createPublicationWorkloadManifestEntries(),
        ...createAlmScaleDiagnosticEntries(),
        createDiagnosticBarrierHealth2AgentEntry(),
        createDiagnosticExpectedFailure1AgentEntry(),
        createDiagnosticRtcRealtime2Agent20hzStressEntry(),
        createDiagnosticRtcMessagesAllPeer50Agent30s20hzTreeEntry(),
        createDiagnosticRtcMessagesPrincipal50Agent60m20hzTreeEntry(),
        ...[5, 10, 20].map(createLongAllPeerEntry),
        createAuthenticationEntry('synchronized', 'login'),
        createAuthenticationEntry('staggered', 'login'),
        createAuthenticationEntry('synchronized', 'convergence'),
        createRtcConvergenceEntry(),
        createAuthenticationEntry('staggered', 'convergence'),
        createAllPeerTreeEntry(75),
        createAllPeerTreeEntry(100),
        ...createRtcMessagesMediumScaleMatrixEntries()
    ];
}
