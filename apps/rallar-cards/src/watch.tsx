import { createRoot } from 'react-dom/client';

import '@shared-react/game-catalogue/game-catalogue.css';
import './cards.css';

import { HeartsViewer } from './hearts/hearts-viewer.tsx';

createRoot(document.getElementById('root')!).render(<HeartsViewer />);
