import { createRoot } from 'react-dom/client';
import { App } from './App';
import { bindFeltTheme } from './store/prefs';
import './styles.css';

bindFeltTheme();
createRoot(document.getElementById('root')!).render(<App />);
