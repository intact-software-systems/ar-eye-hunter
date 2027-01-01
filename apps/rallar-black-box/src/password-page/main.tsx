import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { takePasswordLink } from './password-link.ts';
import './password-page.css';
import { PasswordPage } from './password-page.tsx';

const root = createRoot(document.getElementById('root') as HTMLElement);
let opened = 0;

function openPage(): void {
    root.render(
        <StrictMode>
            <PasswordPage
                key={++opened}
                link={takePasswordLink()}
                apiBaseUrl={import.meta.env.VITE_RALLAR_API_BASE_URL ?? ''}
            />
        </StrictMode>
    );
}

openPage();
// A second link opened in the same tab changes only the part behind the `#`, which loads no page.
addEventListener('hashchange', openPage);
