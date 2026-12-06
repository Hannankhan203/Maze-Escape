
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import './styles/global.css'

import RootErrorBoundary from './components/common/RootErrorBoundary.jsx'
import TouchUnsupportedScreen from './components/gate/TouchUnsupportedScreen.jsx'
import {
  isTouchCapableDevice,
  monitorTouchHardware,
} from './utils/deviceSupport.js'

const rootElement =
  typeof document !== 'undefined' ? document.getElementById('root') : null
let root = null

function renderPreMountBootstrapFallback() {
  if (typeof document === 'undefined') return
  const target = rootElement || document.body
  if (!target) return

  target.innerHTML = ''
  const container = document.createElement('main')
  container.setAttribute('role', 'alert')
  container.style.cssText =
    'min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090d14;color:#f1f5f9;padding:1.5rem;font-family:system-ui,sans-serif;text-align:center;'

  const card = document.createElement('div')
  card.style.cssText =
    'max-width:32rem;padding:2rem;background:#101723;border:1px solid #2c3b52;border-radius:12px;'

  const title = document.createElement('h1')
  title.textContent = 'THE ABYSS'
  title.style.cssText = 'margin:0 0 0.75rem;letter-spacing:0.16em;font-size:1.75rem;'

  const copy = document.createElement('p')
  copy.textContent =
    'The application failed to initialize its display root. Your saved progress and settings have not been modified.'
  copy.style.cssText = 'margin:0 0 1.5rem;color:#cbd5e1;line-height:1.6;font-size:0.95rem;'

  const reloadBtn = document.createElement('button')
  reloadBtn.type = 'button'
  reloadBtn.textContent = 'Reload Application'
  reloadBtn.style.cssText =
    'padding:0.7rem 1.4rem;background:#f59e0b;color:#090d14;border:none;border-radius:6px;font-weight:600;cursor:pointer;'
  reloadBtn.addEventListener('click', () => {
    window.location.reload()
  })

  card.appendChild(title)
  card.appendChild(copy)
  card.appendChild(reloadBtn)
  container.appendChild(card)
  target.appendChild(container)
}

try {
  if (rootElement) {
    root = createRoot(rootElement)
  } else {
    renderPreMountBootstrapFallback()
  }
} catch (mountErr) {
  if (import.meta.env?.DEV) {
    console.error('[THE ABYSS Bootstrap] Failed to create React root:', mountErr)
  }
  renderPreMountBootstrapFallback()
}

let sessionLockedOut = false
let activeStopMonitoring = null

function clearTouchMonitoring() {
  if (typeof activeStopMonitoring === 'function') {
    activeStopMonitoring()
    activeStopMonitoring = null
  }
}

function renderTouchBlockedScreen() {
  sessionLockedOut = true
  clearTouchMonitoring()
  if (!root) return
  root.render(
    <StrictMode>
      <TouchUnsupportedScreen />
    </StrictMode>
  )
}

async function bootDesktopApplication() {
  if (!root) return
  if (sessionLockedOut || isTouchCapableDevice()) {
    renderTouchBlockedScreen()
    return
  }

  if (!activeStopMonitoring) {
    activeStopMonitoring = monitorTouchHardware(() => {
      renderTouchBlockedScreen()
    })
  }

  try {
    const appModule = await import('./App.jsx')

    if (sessionLockedOut || isTouchCapableDevice()) {
      renderTouchBlockedScreen()
      return
    }

    const App = appModule.default

    root.render(
      <StrictMode>
        <RootErrorBoundary>
          <App />
        </RootErrorBoundary>
      </StrictMode>
    )
  } catch (error) {
    if (sessionLockedOut || isTouchCapableDevice()) {
      renderTouchBlockedScreen()
      return
    }

    if (import.meta.env?.DEV) {
      console.error('[THE ABYSS Bootstrap] Failed to load application module:', error)
    }

    root.render(
      <StrictMode>
        <RootErrorBoundary
          initialError={error}
          isBootstrapFallback
          onRetry={() => {
            void bootDesktopApplication()
          }}
        />
      </StrictMode>
    )
  }
}

if (root) {
  if (isTouchCapableDevice()) {
    renderTouchBlockedScreen()
  } else {
    void bootDesktopApplication()
  }
}

