import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Caractères servis par l'application : aucune requête vers Google Fonts.
import '@fontsource-variable/manrope'
import '@fontsource-variable/fraunces/opsz.css'
import './index.css'
import App from './App.tsx'

// Safari sur iPhone n'applique :active (bouton enfoncé) que si la page écoute les touchers.
document.addEventListener('touchstart', () => {}, { passive: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
