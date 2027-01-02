import { createRoot } from 'react-dom/client';

import '@shared-react/game-catalogue/game-catalogue.css';
import '@shared-react/room-viewing/room-viewing-panel.css';
import '@shared-react/game-catalogue/guest-catalogue.css';
import './cards.css';

import { HeartsEntry } from './hearts-entry.tsx';

createRoot(document.getElementById('root')!).render(<HeartsEntry />);
