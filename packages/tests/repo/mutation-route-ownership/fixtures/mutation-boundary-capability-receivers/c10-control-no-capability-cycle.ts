export function ignoreNoCapabilityCycle(): void {
    const run = first({});
    run();

    function first(value: object): () => void {
        return second({ first: first(value) });
    }
    function second(value: object): () => void {
        return first({ second: second(value) });
    }
}
