
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import './styles/tokens.css'
import './styles/components.css'
import './styles/maze.css'
import './styles/settings.css'
import './styles/sandbox.css'
import './styles/auth.css'
import './styles/saveLoad.css'
import './styles/global.css'

import TouchUnsupportedScreen from './components/gate/TouchUnsupportedScreen.jsx'
import {
  isTouchCapableDevice,
  monitorTouchHardware,
} from './utils/deviceSupport.js'

const rootElement = document.getElementById('root')
const root = createRoot(rootElement)

let sessionLockedOut = false

function renderTouchBlockedScreen() {
  sessionLockedOut = true
  root.render(
    <StrictMode>
      <TouchUnsupportedScreen />
    </StrictMode>
  )
}

async function bootDesktopApplication() {
  const stopMonitoring = monitorTouchHardware(() => {
    stopMonitoring()
    renderTouchBlockedScreen()
  })

  try {
    const appModule = await import('./App.jsx')

    if (sessionLockedOut || isTouchCapableDevice()) {
      stopMonitoring()
      renderTouchBlockedScreen()
      return
    }

    const App = appModule.default

    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    )
  } catch (error) {
    if (!sessionLockedOut && !isTouchCapableDevice()) {
      stopMonitoring()
      throw error
    }
  }
}

if (isTouchCapableDevice()) {
  renderTouchBlockedScreen()
} else {
  void bootDesktopApplication()
}
