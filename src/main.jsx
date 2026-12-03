import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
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
    const [, appModule] = await Promise.all([
      import('./styles/global.css'),
      import('./App.jsx'),
    ])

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
      throw error
    }
  }
}

if (isTouchCapableDevice()) {
  renderTouchBlockedScreen()
} else {
  void bootDesktopApplication()
}

