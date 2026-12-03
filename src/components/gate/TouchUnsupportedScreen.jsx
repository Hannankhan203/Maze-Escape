import bgImage from '../../assets/images/start_screen_background_1795627907701.jpg'
import '../../styles/touch-block.css'

export default function TouchUnsupportedScreen() {
  return (
    <main
      className="lv-touch-gate"
      aria-labelledby="touch-gate-title"
      data-testid="touch-unsupported-screen"
    >
      <div
        className="lv-touch-gate__backdrop"
        aria-hidden="true"
        style={{ backgroundImage: `url(${bgImage})` }}
      />
      <div className="lv-touch-gate__vignette" aria-hidden="true" />
      <div className="lv-touch-gate__emergency-glow" aria-hidden="true" />
      <div className="lv-touch-gate__fog" aria-hidden="true" />
      <div className="lv-touch-gate__scanlines" aria-hidden="true" />

      <section
        className="lv-touch-gate__terminal"
        aria-describedby="touch-gate-status touch-gate-lead touch-gate-explanation"
      >
        <header className="lv-touch-gate__header">
          <div className="lv-touch-gate__emblem" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <rect width="32" height="32" rx="6" fill="#090D14" />
              <rect
                x="2"
                y="2"
                width="28"
                height="28"
                rx="5"
                stroke="#2C3B52"
                strokeWidth="2"
              />
              <path
                d="M8 8h16v7h-7v9H8V8Z"
                stroke="#F1F5F9"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <circle cx="22" cy="22" r="3" fill="#F59E0B" />
            </svg>
          </div>
          <h1 id="touch-gate-title" className="lv-touch-gate__brand">
            MAZE ESCAPE
          </h1>
        </header>

        <div className="lv-touch-gate__divider" aria-hidden="true" />

        <div className="lv-touch-gate__status-block">
          <h2 id="touch-gate-status" className="lv-touch-gate__status">
            APP COMING SOON
          </h2>
        </div>

        <div className="lv-touch-gate__copy">
          <p id="touch-gate-lead" className="lv-touch-gate__lead">
            Want to explore Lumen Vault? A dedicated app for touch devices is coming
            soon.
          </p>
          <p id="touch-gate-explanation" className="lv-touch-gate__body">
            Maze Escape is currently playable only on desktop browsers using a
            keyboard and mouse. Touchscreen devices, including tablets and
            touchscreen laptops, will be supported through a future downloadable
            app.
          </p>
        </div>

        <footer className="lv-touch-gate__footer">
          <span>THE FACILITY IS WAITING.</span>
        </footer>
      </section>
    </main>
  )
}
