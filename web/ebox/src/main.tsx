import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import './i18n'
import './styles.css'
import './appearance'
import { App } from './app'
import { registerServiceWorker } from './push'

registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
