import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './ui/anke-theme.css';
import {ensureAnkeMagicRailStyles} from './ui/anke-ui-kit';
import {purgeStaleServiceWorkersAndCaches} from './core/standalone-app-shell';

// Immediately purge stale Service Workers and caches so live deployments never mix old CSS/JS
purgeStaleServiceWorkersAndCaches();
ensureAnkeMagicRailStyles();

createRoot(document.getElementById('root')!).render(<App />);
