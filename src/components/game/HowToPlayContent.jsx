// How To Play instructions panel with canonical Wraith, Phantom, and Revenant enemy guidance.
export default function HowToPlayContent() {
  return (
    <div className="lv-instructions-content lv-start-info-content">
      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Movement &amp; Camera</h3>
        <p className="lv-start-info-section__body">
          Use <strong>W A S D</strong> or arrow keys to navigate corridors. Move your mouse to scan your surroundings. Click the viewport to lock cursor control for smooth 360° turning. Press <strong>C</strong> to toggle between First-Person and Third-Person perspective, and press <strong>V</strong> to cycle Third-Person camera distance (Close, Medium, Far).
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Sprinting &amp; Stamina</h3>
        <p className="lv-start-info-section__body">
          Hold <strong>Shift</strong> to sprint through dangerous areas. Keep an eye on your stamina bar; exhaustion temporarily slows your movement.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Enemy Evasion</h3>
        <p className="lv-start-info-section__body">
          Relentless hostile entities (Wraith, Phantom, Revenant) roam the maze. Break line-of-sight around corners and sprint through corridors when pursued to evade detection.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Hiding Spots &amp; Stealth</h3>
        <p className="lv-start-info-section__body">
          Approach industrial cover and press <strong>Left-Click</strong> to conceal yourself inside <strong>Metal Lockers</strong>, <strong>Elevated Platforms</strong>, <strong>Pipe Crawlspaces</strong>, <strong>Compressor Machinery</strong>, <strong>Wall Alcoves</strong>, <strong>Heavy Curtains</strong>, <strong>Floor Hatches</strong>, or <strong>Storage Racks</strong>. Press <strong>Right-Click</strong> to leave cover. Keep your flashlight off while hidden, break enemy line-of-sight before slipping inside, and exit before your concealment limit runs out.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Environment &amp; Hazards</h3>
        <p className="lv-start-info-section__body">
          Beware of environmental hazards including steam pipes, electrical wires, ceiling collapses, rotten furniture, falling pipes, and floor grates. Use <strong>Left-Click</strong> to apply repair tape to bursting steam pipes, shut off safe valves, insulate wiring, pick up rubble, grip heavy obstacles, or activate mechanisms; <strong>Right-Click</strong> to place carried objects, release grips, or exit hiding spots.
        </p>
      </section>

      <section className="lv-start-info-section">
        <h3 className="lv-start-info-section__title">Keycards &amp; Soul Shards</h3>
        <p className="lv-start-info-section__body">
          Collect all required resonance keycards to unlock the exit gate. Gather Soul Shards and power-up abilities (Health Capsules, Energy Cells, Warding Charms, etc.) to boost your score and survive.
        </p>
      </section>
    </div>
  )
}
