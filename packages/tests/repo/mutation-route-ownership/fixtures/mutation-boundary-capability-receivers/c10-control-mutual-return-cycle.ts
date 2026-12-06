import type { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';

export function ignoreMutualReturnCycle(repository: ClientStateRepository): void {
    let invoke:
        | ClientStateRepository['insertPrincipal']
        | ClientStateRepository['readSnapshot'] = repository.readSnapshot;
    const run = first({});
    run();
    void invoke({} as never);

    function first(value: object): () => void {
        return second({ first: first(value) });
    }
    function second(value: object): () => void {
        invoke = repository.readSnapshot;
        return first({ second: second(value) });
    }
}
