// On a cold start wait for the installer to serve the build. A failed or
// stalled install must still let the player start online.
async function prepareOfflinePlay(workers: ServiceWorkerContainer) {
    const registration = workers.register('./offline.js', { scope: './', updateViaCache: 'none' });
    if (workers.controller) {
        void registration.catch(() => console.warn('Fjordfall could not check for updates.'));
        return;
    }
    await new Promise<void>((resolve) => {
        let worker: ServiceWorker | null = null;
        let finished = false;
        function finish() {
            finished = true;
            clearTimeout(registrationDeadline);
            clearTimeout(installDeadline);
            workers.removeEventListener('controllerchange', finish);
            worker?.removeEventListener('statechange', check);
            resolve();
        }
        function check() {
            if (!worker || worker.state === 'redundant' || worker.state === 'activated' || workers.controller) {
                finish();
            }
        }
        // Reserve time to load the game online if the worker script stalls.
        // Once registered, let the installer finish within the original total budget.
        const registrationDeadline = window.setTimeout(finish, 3000);
        const installDeadline = window.setTimeout(finish, 8000);
        workers.addEventListener('controllerchange', finish);
        registration.then((result) => {
            if (finished) {
                return;
            }
            clearTimeout(registrationDeadline);
            worker = result?.installing ?? result?.active ?? null;
            worker?.addEventListener('statechange', check);
            check();
        }, finish);
    });
}

try {
    if ('serviceWorker' in navigator) {
        await prepareOfflinePlay(navigator.serviceWorker);
    }
}
catch {
    console.warn('Fjordfall could not prepare offline play. Reopen while connected to try again.');
}
const game = document.querySelector<HTMLTemplateElement>('#fjordfall-game')!;
document.head.append(document.importNode(game.content, true));
export {};
