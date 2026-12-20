import { currentRoutes } from './current-routes.ts';
import { readObservations } from './read-observations.ts';
import {
    routes as reviewed,
    type Route
} from './routes.ts';

const query = new URLSearchParams(location.search);
const observed = query.has('observed');
const recent = !observed && query.has('current');
const view = observed ? '?observed' : recent ? '?current' : './';
document.querySelector('header a[href="' + view + '"]')!.setAttribute('aria-current', 'page');
if (observed) {
    document.querySelector('#measure')!.textContent = 'Size';
    document.querySelector('h1')!.textContent = document.title = 'Observed transitions';
    document.querySelector('#guide')!.textContent =
        'Raw baseline samples. Area groups examples by test subject. Device selects a project. Check the recorded size.';
    document.querySelector('footer')!.textContent =
        'The same label can represent different screens. Following a label does not prove a continuous journey.';
}
else if (recent) {
    document.querySelector('h1')!.textContent = document.title = 'Current routes';
    document.querySelector('#guide')!.textContent =
        'Selected return paths after the fixes. Row numbers refer to the unfiltered baseline source order.';
    document.querySelector('footer')!.textContent =
        'Browser replays only. Each result applies to the stated starting conditions. Physical trials are still open.';
}
const routes = observed ? await readObservations().catch(() => []) : recent ? currentRoutes : reviewed;
const filters = document.querySelector('form')!;
const search = document.querySelector('input')!;
const from = document.querySelector<HTMLSelectElement>('[name=from]')!;
const device = document.querySelector<HTMLSelectElement>('[name=device]')!;
const rows = document.querySelector('tbody')!;
const detail = document.querySelector('article')!;
const follow = document.querySelector<HTMLButtonElement>('#follow')!;
const previous = document.querySelector<HTMLButtonElement>('#previous')!;
const history: { route: Route; values: string[]; query: string; }[] = [];
const fields = ['from', 'mode', 'area', 'priority', 'evidence', 'work'] as const;
const selectors = fields.flatMap((field) => {
    const control = document.querySelector<HTMLSelectElement>('[name=' + field + ']')!;
    const visible = observed ? field === 'area' || field === 'from' : recent || field !== 'area';
    if (!visible) {
        control.closest('label')!.remove();
        return [];
    }
    return [{ field, control }];
});
let selected: Route | undefined;

function updateOptions() {
    const available = routes.filter((route) => !route.device || route.device === device.value);
    for (const { field, control } of selectors) {
        const value = control.value;
        const options = new Set(available.map((route) => route[field] ?? 'Unclassified'));
        control.options.length = 1;
        for (const option of [...options].sort()) {
            control.add(new Option(option, option));
        }
        control.value = options.has(value) ? value : '';
    }
}

function matches(route: Route) {
    const query = search.value.trim().toLowerCase();
    return (!route.device || route.device === device.value) &&
        selectors.every(({ field, control }) => !control.value || route[field] === control.value) &&
        [route.from, route.action, route.to, route.note, route.exit].join(' ').toLowerCase().includes(query);
}

function frame(title: string, path: string, screen: string) {
    const link = document.createElement('a');
    link.href = path.replace('{size}', device.value === 'Phone' ? '390' : '820');
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = title + ' (new tab)';
    const image = new Image();
    image.src = link.href;
    image.alt = title + ' · ' + screen;
    link.append(image);
    return link;
}

function show(route: Route) {
    selected = route;
    detail.hidden = false;
    document.querySelector('#context')!.textContent = [route.evidence, route.work, route.priority].join(' · ');
    document.querySelector('h2')!.textContent = route.from + ' → ' + route.to;
    document.querySelector('#note')!.textContent = route.action + ' — ' + route.note;
    document.querySelector('#exit')!.textContent = route.exit;
    const screens = document.querySelector('#screens')!;
    screens.replaceChildren();
    if (route.images) {
        screens.append(frame('Before', route.images[0], route.from), frame('After', route.images[1], route.to));
    }
    follow.disabled = !routes.some((next) => next.from === route.to && (!next.device || next.device === device.value));
}

function render(prefer?: Route) {
    const results = routes.filter(matches);
    rows.replaceChildren();
    previous.disabled = history.length === 0;
    selected = prefer && results.includes(prefer) ? prefer : results[0];
    document.querySelector('#count')!.textContent = results.length
        ? results.length + (results.length === 1 ? ' route · ' : ' routes · ') + device.value
        : 'No matching routes.';
    if (selected) {
        show(selected);
    }
    else {
        detail.hidden = true;
        document.querySelector('#screens')!.replaceChildren();
    }
    for (const route of results) {
        const row = rows.insertRow();
        row.insertCell().textContent = route.from;
        const button = document.createElement('button');
        button.textContent = route.action;
        button.setAttribute('aria-pressed', String(route === selected));
        button.onclick = () => {
            rows.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
            button.setAttribute('aria-pressed', 'true');
            show(route);
            document.querySelector('h2')!.focus();
        };
        row.insertCell().append(button);
        row.insertCell().textContent = route.to;
        row.insertCell().textContent = 'size' in route ? String(route.size) : route.priority;
    }
    if (prefer) {
        rows.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' });
    }
}

follow.onclick = () => {
    if (!selected) {
        return;
    }
    history.push({ route: selected, query: search.value, values: selectors.map(({ control }) => control.value) });
    search.value = '';
    for (const { control } of selectors) {
        control.value = '';
    }
    from.value = selected.to;
    render();
};
previous.onclick = () => {
    const step = history.pop();
    if (step) {
        search.value = step.query;
        selectors.forEach(({ control }, index) => control.value = step.values[index]);
        render(step.route);
    }
};
filters.oninput = (event) => {
    history.length = 0;
    if (event.target === device) {
        updateOptions();
    }
    render();
};
filters.onsubmit = (event) => event.preventDefault();
filters.onreset = () => {
    history.length = 0;
    // The browser restores the form defaults after dispatching reset.
    requestAnimationFrame(() => {
        updateOptions();
        render();
    });
};
if (observed && !routes.length) {
    filters.remove();
    document.querySelector('.workspace')!.remove();
    document.querySelector('#count')!.textContent =
        'Could not load observations.tsv or owners.tsv. Reload to retry or choose another view.';
}
else {
    updateOptions();
    render();
}
