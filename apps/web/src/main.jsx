import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import './styles/index.css';

try {
  document.documentElement.dataset.theme = localStorage.getItem('branchforge-workbench') === 'light' ? 'light' : 'dark';
} catch {}
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
