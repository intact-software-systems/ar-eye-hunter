import { runManagedClusterProof } from './run-managed-cluster-proof.mts';
import { SessionOwnershipClusterScenario } from './session-ownership/session-ownership-cluster-scenario.mts';

async function runSessionOwnershipClusterProof(): Promise<void> {
    const artifactDir = await runManagedClusterProof({
        applicationNamePrefix: 'session-ownership-proof',
        // The faulted process must hold the work a production process holds: see the process fault scenarios.
        queueWorkers: 'every-process',
        runScenario: (scenario) => new SessionOwnershipClusterScenario(scenario).run()
    });
    console.log(
        'PASS: a session has one owning socket across handover, process fault and logout, which takes each signal once. ' +
            `Artifacts: ${artifactDir}`
    );
}

if (import.meta.main) {
    await runSessionOwnershipClusterProof();
}
