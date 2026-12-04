import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { createApi } from './services/api'
import './styles.css'

const root = createRoot(document.getElementById('root')!)

try {
  root.render(<StrictMode><App api={createApi()} /></StrictMode>)
} catch (error) {
  const message = error instanceof Error ? error.message : 'The parking service is not available.'
  root.render(<main className="configuration-error"><h1>ParkSense is not ready</h1><p>{message}</p><p>Ask your administrator to configure the production frontend, then reload this page.</p></main>)
}
