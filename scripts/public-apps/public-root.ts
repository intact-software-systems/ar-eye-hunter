export function publicRoot(worker: string): string {
    if (!/^[a-z0-9-]+$/.test(worker)) {
        throw new Error('Invalid Worker name');
    }
    return `https://${worker}.intact-software-systems.workers.dev/`;
}
