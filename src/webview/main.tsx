import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('No se encontró el contenedor raíz de la Webview.');
}

createRoot(container).render(<App />);
