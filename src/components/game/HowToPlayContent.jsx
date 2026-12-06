// How To Play instructions panel with complete desktop controls, Flare Gun mechanics, and ability shortcuts.
export default function HowToPlayContent() {
  return (
    <div className="lv-instructions-content lv-start-info-content">
      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Movement, Sprinting &amp; Camera</h3>
        <p className="lv-start-info-section__body">
          Use <strong>W A S D</strong> or the <strong>Arrow Keys</strong> to navigate corridors, and hold <strong>Shift</strong> to sprint through dangerous sectors (watch your stamina bar—exhaustion temporarily slows movement). Move your mouse to look around; click the viewport to lock the cursor for smooth 360° turning. Press <strong>C</strong> to toggle between First-Person and Third-Person perspective, and press <strong>V</strong> to cycle Third-Person camera distance (Close, Medium, Far).
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Flare Gun Equipment, Aiming, Firing &amp; Reloading</h3>
        <p className="lv-start-info-section__body">
          Scroll <strong>Mouse Wheel Up</strong> to draw the Flare Gun, or scroll <strong>Mouse Wheel Down</strong> to switch back to Empty Hands (the Flare Gun also auto-holsters when entering hiding spots or interacting with hazards). Hold <strong>Right-Click</strong> to aim down sights and press <strong>Left-Click</strong> to fire—you can hold <strong>Right-Click</strong> to aim and press <strong>Left-Click</strong> simultaneously to fire while maintaining aim, or fire directly from the hip with <strong>Left-Click</strong>.
        </p>
        <p className="lv-start-info-section__body">
          The Flare Gun uses a single-shot break-action chamber with a maximum capacity of <strong>3 rounds</strong> (<strong>1 chambered + 2 reserve</strong>). After firing, press <strong>R</strong> to manually reload from reserve (1.65s). Ammunition automatically replenishes to <strong>3 rounds</strong> at the start of every new level and when restarting or retrying a level (never exceeding 3 rounds); scarce Flare Ammo crates (+2 rounds, up to the 3-round cap) also appear in deeper sectors. Direct flare hits temporarily incapacitate hostile entities (<strong>Wraith</strong>, <strong>Phantom</strong>, <strong>Revenant</strong>) and cast bright corridor illumination.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Flashlight &amp; Wayfinder Navigation</h3>
        <p className="lv-start-info-section__body">
          Press <strong>L</strong> to toggle your flashlight on or off. The beam drains battery while active—conserve charge in safe corridors, recharge with <strong>Energy Cells</strong> (+30% battery), and switch it off while hiding. Press <strong>H</strong> to trigger the <strong>Wayfinder</strong> breadcrumb pulse toward the nearest uncollected keycard or the unlocked extraction gate.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Stored Abilities &amp; Tactical Shortcuts</h3>
        <p className="lv-start-info-section__body">
          Tactical relics are stored in your HUD inventory upon pickup and activated on demand via keyboard shortcuts or by clicking their HUD slots: <strong>Phantom Veil (Q)</strong> grants 4s of stealth concealment from enemy detection; <strong>Time Fragment (T)</strong> slows enemies within 8 tiles by 50% for 5s; <strong>Watcher&apos;s Eye (F)</strong> reveals enemies within 10 tiles through walls and on the minimap for 6s; and <strong>Echo Pulse (E)</strong> emits a shockwave that stuns enemies within 6 tiles for 2s.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Keycards, Soul Shards &amp; Automatic Pickups</h3>
        <p className="lv-start-info-section__body">
          Collect all required <strong>Resonance Keycards</strong> to unlock the extraction elevator gate. Gather <strong>Soul Shards</strong> (+125 score each) and immediate survival pickups: <strong>Health Capsules</strong> (+25% health), <strong>Energy Cells</strong> (+30% battery), <strong>Warding Charms</strong> (passively absorbs one enemy hit), <strong>Spectral Compass</strong> (attracts nearby Soul Shards for 6s), <strong>Spirit Lantern</strong> (illuminates surroundings and reveals paths within 8 tiles for 8s), and <strong>Echo Reveal</strong> (highlights the shortest path to the exit for 4.5s).
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Hiding Spots &amp; Stealth Evasion</h3>
        <p className="lv-start-info-section__body">
          Relentless entities (<strong>Wraith</strong>, <strong>Phantom</strong>, <strong>Revenant</strong>) patrol the maze. Break line-of-sight around corners before approaching industrial cover, then press <strong>Left-Click</strong> to conceal yourself inside <strong>Metal Lockers</strong>, <strong>Elevated Platforms</strong>, <strong>Pipe Crawlspaces</strong>, <strong>Compressor Machinery</strong>, <strong>Wall Alcoves</strong>, <strong>Heavy Curtains</strong>, <strong>Floor Hatches</strong>, or <strong>Storage Racks</strong>. Keep your flashlight (<strong>L</strong>) off while concealed, and press <strong>Right-Click</strong> to exit cover before the concealment timer expires.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Environmental Hazards &amp; Interactions</h3>
        <p className="lv-start-info-section__body">
          Navigate around or neutralize industrial hazards including steam pipes, electrical wires, ceiling collapses, rotten furniture, falling pipes, and floor grates. With Empty Hands, use <strong>Left-Click</strong> to apply repair tape to bursting steam pipes, shut off valves, insulate live wiring, pick up rubble, grip heavy obstacles, or activate mechanisms; press <strong>Right-Click</strong> to place carried items or release grips.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Pause, Cloud Saves &amp; Custom Controls</h3>
        <p className="lv-start-info-section__body">
          Press <strong>P</strong> or <strong>Escape</strong> at any time to pause or resume your run, restart the current level, manage Cloud Saves, review the Abilities catalog, or customize keyboard bindings in Settings.
        </p>
      </section>
    </div>
  )
}
