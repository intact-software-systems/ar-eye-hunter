import { runManagedClusterProof } from './run-managed-cluster-proof.mts';
import { SessionOwnershipClusterScenario } from './session-ownership/session-ownership-cluster-scenario.mts';

async function runSessionOwnershipClusterProof(): Promise<void> {
    const artifactDir = await runManagedClusterProof({
        applicationNamePrefix: 'session-ownership-proof',
        runScenario: (scenario) => new SessionOwnershipClusterScenario(scenario).run()
    });
    console.log(
        'PASS: a session that reconnects on another process has one socket, which takes each signal once. ' +
            `Artifacts: ${artifactDir}`
    );
}

if (import.meta.main) {
    await runSessionOwnershipClusterProof();
}
