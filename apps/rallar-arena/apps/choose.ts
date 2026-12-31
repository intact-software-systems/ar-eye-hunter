import { renderSVG } from 'uqr';

const filters = document.querySelector<HTMLElement>('#filters')!;
const search = filters.querySelector('input')!;
const purpose = filters.querySelector('select')!;
const count = filters.querySelector('span')!;
const articles = [...document.querySelectorAll('article')].map((article) => ({
    article,
    text: [article.querySelector('h2')!.textContent, article.querySelector('p')!.textContent].join(' ').toLowerCase()
}));
const dialog = document.querySelector('dialog')!;
const link = dialog.querySelector('input')!;
const qr = dialog.querySelector('img')!;
const message = dialog.querySelector('div')!;

function share(title: string, href: string): void {
    dialog.querySelector('h2')!.textContent = title;
    message.textContent = '';
    link.value = href;
    dialog.showModal();
    qr.hidden = true;
    try {
        const svg = renderSVG(href, { border: 4 });
        qr.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        qr.hidden = false;
    }
    catch {
        message.textContent = 'QR unavailable. Share the link instead.';
    }
}

qr.onerror = () => {
    qr.hidden = true;
};

dialog.querySelector('button')!.onclick = async () => {
    const href = link.value;
    try {
        await navigator.clipboard.writeText(href);
        if (link.value === href) {
            message.textContent = 'Link copied';
        }
    }
    catch {
        if (dialog.open && link.value === href) {
            link.select();
            message.textContent = 'Copy the selected link.';
        }
    }
};

function showMatches(): void {
    const query = search.value.trim().toLowerCase();
    let total = 0;
    for (const { article, text } of articles) {
        const matches = !purpose.value || article.dataset.purpose!.split(' ').includes(purpose.value);
        article.hidden = !matches || !text.includes(query);
        if (!article.hidden) {
            total++;
        }
    }
    count.textContent = total ? total + (total === 1 ? ' app' : ' apps') : 'No apps found. Try another search.';
    history.replaceState({ query: search.value, purpose: purpose.value }, '');
}

for (const { article } of articles) {
    for (const category of article.dataset.purpose!.split(' ')) {
        if (![...purpose.options].some((option) => option.value === category)) {
            purpose.add(new Option(category, category));
        }
    }
    const button = article.querySelector('button')!;
    button.hidden = false;
    button.onclick = () => share(button.textContent, article.querySelector('a')!.href);
}

filters.hidden = false;
filters.oninput = showMatches;
filters.querySelector('button')!.onclick = () => {
    search.value = purpose.value = '';
    showMatches();
    search.focus();
};
window.onpageshow = () => {
    search.value = history.state?.query ?? '';
    purpose.value = history.state?.purpose ?? '';
    showMatches();
};
