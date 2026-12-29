export function element(id: string) {
    const node = document.getElementById(id);
    if (!node) {
        throw new Error('Missing ' + id);
    }
    return node;
}
export function button(id: string) {
    const node = element(id);
    if (!(node instanceof HTMLButtonElement)) {
        throw new Error('Missing button ' + id);
    }
    return node;
}
