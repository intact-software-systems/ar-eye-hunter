import { createRoot } from 'react-dom/client';

import '@shared-react/game-catalogue/game-catalogue.css';
import '../table.css';

import { CheckersViewer } from './checkers-viewer.tsx';

createRoot(document.getElementById('root')!).render(<CheckersViewer />);
