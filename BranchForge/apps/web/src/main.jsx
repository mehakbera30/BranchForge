import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import './styles/index.css';

// Sync persisted theme before first paint
try {
  const saved = JSON.parse(localStorage.getItem('branchforge-workspace') || '{}');
  if (saved?.state?.theme === 'light' || saved?.state?.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', saved.state.theme);
  }
} catch {
  // Default dark theme stays active
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
