import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Caractères servis par l'application : aucune requête vers Google Fonts.
import '@fontsource-variable/manrope'
import '@fontsource-variable/fraunces/opsz.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
