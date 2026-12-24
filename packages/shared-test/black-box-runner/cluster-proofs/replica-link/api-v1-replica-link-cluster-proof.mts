import { runManagedClusterProof } from '../run-managed-cluster-proof.mts';
import { ReplicaLinkClusterScenario } from './replica-link-cluster-scenario.mts';

async function runReplicaLinkClusterProof(): Promise<void> {
    const artifactDir = await runManagedClusterProof({
        applicationNamePrefix: 'replica-link-proof',
        replicaLinks: 'configured',
        runScenario: (scenario) => new ReplicaLinkClusterScenario(scenario).run()
    });
    console.log(`Artifacts: ${artifactDir}`);
}

if (import.meta.main) {
    await runReplicaLinkClusterProof();
}
