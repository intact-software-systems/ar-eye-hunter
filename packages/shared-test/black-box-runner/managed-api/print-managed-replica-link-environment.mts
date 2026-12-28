/**
 * Prints, as shell exports, the replica link settings of a local API process on PostgreSQL pub/sub:
 * `eval "$(bun run print-managed-replica-link-environment.mts <directory> <api port>)"`. The processes of one run
 * name the same directory, whose certificates they share.
 */
import { createManagedReplicaLinkEnvironment } from './create-managed-replica-link-environment.mts';

const [directory, apiPort] = process.argv.slice(2);
if (directory === undefined || !Number.isSafeInteger(Number(apiPort))) {
    throw new Error('Usage: print-managed-replica-link-environment.mts <directory> <api port>');
}
for (
    const [name, value] of Object.entries(createManagedReplicaLinkEnvironment(directory, process.env)(Number(apiPort)))
) {
    console.log(`export ${name}='${value.replaceAll('\'', '\'\\\'\'')}'`);
}
