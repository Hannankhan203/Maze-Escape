import { useEffect, useMemo, useState } from 'react'
import Button from '../common/Button.jsx'
import {
  SANDBOX_CATEGORIES,
  SANDBOX_CATEGORY_IDS,
  addManualPlacement,
  clearManualPlacements,
  createDefaultSandboxConfig,
  isItemQuantityEligible,
  removeManualPlacement,
  setSandboxSeed,
  validateSandboxConfig,
} from '../../game/sandbox/sandboxConfig.js'
import { generateMaze } from '../../game/generation/mazeGenerator.js'
import { CELL_TYPES } from '../../game/generation/mazeConfig.js'
import {
  DEFAULT_INITIAL_LEVEL,
  getLevelConfig,
  normalizeBaseSeed,
} from '../../game/mechanics/levelProgression.js'

const MAX_UNDO_HISTORY = 50
const DEFAULT_PREVIEW_SEED = 123456

function createRandomSandboxSeed() {
  return Math.floor(Math.random() * 900000) + 100000
}

export default function ManualGridEditorModal({
  sandboxConfig = null,
  onChangeConfig = null,
  onStartTestLevel = null,
  onBack = null,
  initialFocusCoord = null,
}) {
  const [config, setConfig] = useState(
    () => sandboxConfig || createDefaultSandboxConfig()
  )
  const [history, setHistory] = useState(() => [
    sandboxConfig || createDefaultSandboxConfig(),
  ])
  const [historyIndex, setHistoryIndex] = useState(0)
  const [activeCategoryId, setActiveCategoryId] = useState(() => {
    if (
      initialFocusCoord?.categoryId &&
      SANDBOX_CATEGORIES.some((c) => c.id === initialFocusCoord.categoryId)
    ) {
      return initialFocusCoord.categoryId
    }
    return SANDBOX_CATEGORY_IDS.HAZARDS
  })
  const [selectedItemId, setSelectedItemId] = useState(
    () => initialFocusCoord?.itemId || null
  )
  const [focusedCell, setFocusedCell] = useState(() =>
    Number.isInteger(initialFocusCoord?.row) &&
    Number.isInteger(initialFocusCoord?.col)
      ? { row: initialFocusCoord.row, col: initialFocusCoord.col }
      : null
  )
  const [previewSeed, setPreviewSeed] = useState(() =>
    Number.isInteger(sandboxConfig?.seed) && sandboxConfig.seed > 0
      ? sandboxConfig.seed
      : DEFAULT_PREVIEW_SEED
  )
  const [zoomLevel, setZoomLevel] = useState(1)
  const [feedbackNotice, setFeedbackNotice] = useState(() =>
    Number.isInteger(initialFocusCoord?.row) &&
    Number.isInteger(initialFocusCoord?.col)
      ? {
          type: 'info',
          message: `Focused coordinate (${initialFocusCoord.row}, ${initialFocusCoord.col})${
            initialFocusCoord.itemId ? ` · ${initialFocusCoord.itemId}` : ''
          }`,
        }
      : null
  )

  const activeCategoryMeta =
    SANDBOX_CATEGORIES.find((cat) => cat.id === activeCategoryId) ||
    SANDBOX_CATEGORIES[0]

  const effectivePreviewSeed =
    Number.isInteger(config?.seed) && config.seed > 0 ? config.seed : previewSeed

  // Match the exact Level 1 seed derivation, 21x21 grid dimensions, and 0.12
  // Sandbox braidFactor used by createStartSandboxAction / applyStartSandboxTransition.
  const previewMaze = useMemo(() => {
    try {
      const normalizedBase = normalizeBaseSeed(
        Number(effectivePreviewSeed) || DEFAULT_PREVIEW_SEED
      )
      const levelConfig = getLevelConfig(DEFAULT_INITIAL_LEVEL, normalizedBase)
      return generateMaze({
        seed: levelConfig.seed,
        baseSeed: levelConfig.baseSeed,
        level: DEFAULT_INITIAL_LEVEL,
        sandboxConfig: config,
      })
    } catch {
      return null
    }
  }, [config, effectivePreviewSeed])

  const validation = useMemo(() => validateSandboxConfig(config), [config])

  // Escape-to-close containment: close Manual Grid Editor and return to
  // DeveloperSandboxView without letting StartScreen's global Escape listener
  // exit the entire Developer Sandbox back to the Start Screen main menu.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof onBack !== 'function') {
      return undefined
    }

    const handleKeyDown = (event) => {
      if (
        !event ||
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.key !== 'Escape'
      ) {
        return
      }
      const target = event.target
      const tagName = target?.tagName ? String(target.tagName).toUpperCase() : ''
      if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation?.()
      onBack()
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [onBack])

  const commitConfig = (nextConfig, notices = []) => {
    const nextSlice = history.slice(0, historyIndex + 1)
    nextSlice.push(nextConfig)
    const bounded =
      nextSlice.length > MAX_UNDO_HISTORY
        ? nextSlice.slice(nextSlice.length - MAX_UNDO_HISTORY)
        : nextSlice
    setHistory(bounded)
    setHistoryIndex(bounded.length - 1)
    setConfig(nextConfig)
    onChangeConfig?.(nextConfig, notices)
  }

  const handleUndo = () => {
    if (historyIndex > 0) {
      const prev = history[historyIndex - 1]
      setHistoryIndex(historyIndex - 1)
      setConfig(prev)
      if (Number.isInteger(prev?.seed) && prev.seed > 0) {
        setPreviewSeed(prev.seed)
      }
      setFeedbackNotice({ type: 'info', message: 'Reverted last placement change.' })
      onChangeConfig?.(prev, [])
    }
  }

  const handleRedo = () => {
    if (historyIndex < history.length - 1) {
      const next = history[historyIndex + 1]
      setHistoryIndex(historyIndex + 1)
      setConfig(next)
      if (Number.isInteger(next?.seed) && next.seed > 0) {
        setPreviewSeed(next.seed)
      }
      setFeedbackNotice({ type: 'info', message: 'Reapplied placement change.' })
      onChangeConfig?.(next, [])
    }
  }

  const handleNewPreviewSeed = () => {
    const nextSeed = createRandomSandboxSeed()
    setPreviewSeed(nextSeed)
    const seeded = setSandboxSeed(config, nextSeed)
    commitConfig(seeded.config, seeded.notices)
    setFeedbackNotice({
      type: 'info',
      message: `Generated and locked new preview seed: ${nextSeed}.`,
    })
  }

  const handleCellClick = (row, col) => {
    setFocusedCell({ row, col })
    const grid = previewMaze?.grid
    if (!grid || grid[row]?.[col] !== CELL_TYPES.PATH) {
      setFeedbackNotice({
        type: 'warning',
        message: `Cell (${row}, ${col}) is a wall — cannot place entities here.`,
      })
      return
    }

    if (
      (previewMaze.start.row === row && previewMaze.start.col === col) ||
      (previewMaze.exit.row === row && previewMaze.exit.col === col)
    ) {
      setFeedbackNotice({
        type: 'warning',
        message: `Cell (${row}, ${col}) is the ${
          previewMaze.start.row === row && previewMaze.start.col === col
            ? 'Start'
            : 'Exit'
        } cell — entities cannot spawn here.`,
      })
      return
    }

    if (!selectedItemId) {
      setFeedbackNotice({
        type: 'info',
        message: `Inspecting cell (${row}, ${col}). Select an entity from the palette to place one.`,
      })
      return
    }

    if (!isItemQuantityEligible(activeCategoryId, selectedItemId)) {
      setFeedbackNotice({
        type: 'warning',
        message: `${selectedItemId} is an architectural layer and does not support manual coordinate placement.`,
      })
      return
    }

    if (activeCategoryId === SANDBOX_CATEGORY_IDS.ENEMIES) {
      const distToStart =
        Math.abs(row - previewMaze.start.row) +
        Math.abs(col - previewMaze.start.col)
      if (distToStart < 3) {
        setFeedbackNotice({
          type: 'error',
          message: `Cannot place enemy at (${row}, ${col}): violates minimum start safety distance (${distToStart} < 3 tiles).`,
        })
        return
      }
    }

    // If config.seed is null, persist the active preview seed before applying
    // the manual placement so the preview topology is preserved at runtime.
    let baseForPlacement = config
    if (!Number.isInteger(baseForPlacement?.seed) || baseForPlacement.seed <= 0) {
      const seeded = setSandboxSeed(baseForPlacement, effectivePreviewSeed)
      baseForPlacement = seeded.config
    }

    const result = addManualPlacement(
      baseForPlacement,
      activeCategoryId,
      selectedItemId,
      row,
      col
    )
    commitConfig(result.config, result.notices)
    setFeedbackNotice({
      type: result.notices?.length ? 'warning' : 'success',
      message:
        result.notices?.[0] ||
        `Updated manual placement for ${selectedItemId} at (${row}, ${col}).`,
    })
  }

  const handleRemoveSinglePlacement = (categoryId, itemId, row, col) => {
    const result = removeManualPlacement(config, categoryId, itemId, row, col)
    commitConfig(result.config, result.notices)
    setFeedbackNotice({
      type: 'info',
      message: `Removed manual ${itemId} placement at (${row}, ${col}).`,
    })
  }

  const handleClearSelected = () => {
    if (!selectedItemId) return
    const result = clearManualPlacements(config, activeCategoryId, selectedItemId)
    commitConfig(result.config, result.notices)
    setFeedbackNotice({
      type: 'info',
      message: `Cleared all manual placements for ${selectedItemId}.`,
    })
  }

  const handleClearAll = () => {
    const draft = JSON.parse(JSON.stringify(config))
    for (const cat of SANDBOX_CATEGORIES) {
      for (const item of cat.items) {
        if (draft.categories[cat.id]?.items[item.id]) {
          draft.categories[cat.id].items[item.id].manualPlacements = []
        }
      }
    }
    commitConfig(draft, ['Cleared all manual placements across categories.'])
    setFeedbackNotice({
      type: 'info',
      message: 'Cleared all manual placements across all categories.',
    })
  }

  const handleLaunchFromManualEditor = () => {
    if (!validation.valid) return
    let launchConfig = config
    if (!Number.isInteger(launchConfig?.seed) || launchConfig.seed <= 0) {
      const seeded = setSandboxSeed(launchConfig, effectivePreviewSeed)
      launchConfig = seeded.config
      commitConfig(launchConfig, seeded.notices)
    }
    onStartTestLevel?.(launchConfig)
  }

  // Gather eligible manual placements for rendering & cell inspector.
  // Only include placements for items that are enabled and have non-zero quantity
  // so the preview grid never shows placements that runtime generation would ignore.
  const placedItemsMap = useMemo(() => {
    const map = new Map() // "row,col" -> [{ categoryId, itemId, row, col, index, id }]
    for (const cat of SANDBOX_CATEGORIES) {
      const itemsMap = config.categories?.[cat.id]?.items || {}
      for (const [itemId, entry] of Object.entries(itemsMap)) {
        const isRuntimeEligible =
          Boolean(entry?.enabled) &&
          entry?.quantity !== 0 &&
          isItemQuantityEligible(cat.id, itemId)
        if (!isRuntimeEligible) continue

        if (Array.isArray(entry.manualPlacements)) {
          entry.manualPlacements.forEach((p, index) => {
            if (!p || !Number.isInteger(p.row) || !Number.isInteger(p.col)) return
            const key = `${p.row},${p.col}`
            if (!map.has(key)) map.set(key, [])
            map.get(key).push({
              categoryId: cat.id,
              itemId,
              row: p.row,
              col: p.col,
              index,
              id: p.id || null,
            })
          })
        }
      }
    }
    return map
  }, [config])

  const focusedCellPlacements = focusedCell
    ? placedItemsMap.get(`${focusedCell.row},${focusedCell.col}`) || []
    : []

  const focusedCellTypeLabel = (() => {
    if (!focusedCell || !previewMaze?.grid) return null
    const { row, col } = focusedCell
    if (previewMaze.start.row === row && previewMaze.start.col === col) {
      return 'Start Elevator'
    }
    if (previewMaze.exit.row === row && previewMaze.exit.col === col) {
      return 'Exit Gate'
    }
    return previewMaze.grid[row]?.[col] === CELL_TYPES.PATH
      ? 'Walkable Corridor'
      : 'Solid Wall'
  })()

  const cellPixelSize = Math.round(22 * zoomLevel)

  return (
    <div
      className="lv-sandbox-view lv-manual-editor"
      data-testid="manual-grid-editor-view"
    >
      {/* Editor Header & Controls Bar */}
      <div className="lv-sandbox-section-bar">
        <div className="lv-sandbox-section-bar__copy">
          <h2 className="lv-sandbox-section-bar__title">
            Manual Grid Placement Editor
          </h2>
          <p className="lv-sandbox-section-bar__desc">
            Inspect maze topology and assign exact cell coordinates for entities. Base Seed:{' '}
            {effectivePreviewSeed}
            {config?.seed ? ' (Locked)' : ' (Preview)'} · Dimensions:{' '}
            {previewMaze ? `${previewMaze.rows}x${previewMaze.cols}` : '...'}
          </p>
        </div>
        <div className="lv-sandbox-section-bar__actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleNewPreviewSeed}
            data-testid="manual-editor-new-seed-btn"
          >
            New Preview Seed
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={historyIndex <= 0}
            onClick={handleUndo}
            data-testid="manual-editor-undo-btn"
          >
            Undo
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={historyIndex >= history.length - 1}
            onClick={handleRedo}
            data-testid="manual-editor-redo-btn"
          >
            Redo
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleClearAll}
            data-testid="manual-editor-clear-all-btn"
          >
            Clear All Placements
          </Button>
        </div>
      </div>

      <div className="lv-manual-layout">
        {/* Left Sidebar: Category & Entity Palette + Cell Inspector */}
        <div className="lv-manual-sidebar">
          <div className="lv-manual-palette-header">
            <h3 className="lv-manual-palette-title">Entity Palette</h3>
            <label htmlFor="manual-editor-category-select" className="lv-manual-sr-only">
              Filter Palette by Category
            </label>
          </div>

          <div
            className="lv-manual-category-filter"
            role="group"
            aria-label="Entity palette categories"
          >
            {SANDBOX_CATEGORIES.map((cat) => {
              const isActive = activeCategoryId === cat.id
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={isActive}
                  className={[
                    'lv-manual-category-btn',
                    isActive ? 'lv-manual-category-btn--active' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  data-testid={`manual-category-btn-${cat.id}`}
                  onClick={() => {
                    setActiveCategoryId(cat.id)
                    setSelectedItemId(null)
                  }}
                >
                  {cat.shortLabel}
                </button>
              )
            })}
          </div>

          <div
            className="lv-manual-palette-list"
            role="listbox"
            aria-label={`${activeCategoryMeta.label} entity palette`}
          >
            {activeCategoryMeta.items.map((item) => {
              const entry =
                config.categories?.[activeCategoryId]?.items?.[item.id] || {}
              const isRuntimeEnabled =
                Boolean(entry?.enabled) && entry?.quantity !== 0
              const manualCount =
                isRuntimeEnabled && Array.isArray(entry.manualPlacements)
                  ? entry.manualPlacements.length
                  : 0
              const isSelected = selectedItemId === item.id
              const eligible = isItemQuantityEligible(activeCategoryId, item.id)

              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  aria-label={`${item.label}, ${
                    eligible
                      ? `Config quantity ${
                          entry.quantity !== null && entry.quantity !== undefined
                            ? entry.quantity
                            : 'Auto'
                        }, Placed ${manualCount}${!isRuntimeEnabled ? ' (Currently disabled)' : ''}`
                      : 'Architectural layer (ineligible for manual placement)'
                  }`}
                  className={[
                    'lv-manual-palette-item',
                    isSelected ? 'lv-manual-palette-item--selected' : '',
                    !eligible ? 'lv-manual-palette-item--ineligible' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => setSelectedItemId(item.id)}
                  data-testid={`palette-item-${activeCategoryId}-${item.id}`}
                >
                  <div className="lv-manual-palette-item__info">
                    <span className="lv-manual-palette-item__label">
                      {item.label}
                    </span>
                    <span className="lv-manual-palette-item__meta">
                      {eligible
                        ? `Config Qty: ${
                            entry.quantity !== null && entry.quantity !== undefined
                              ? entry.quantity
                              : 'Auto'
                          } · Placed: ${manualCount}${
                            !isRuntimeEnabled ? ' · Disabled' : ''
                          }`
                        : 'Architectural layer'}
                    </span>
                  </div>
                  {manualCount > 0 ? (
                    <span className="lv-manual-palette-item__badge">
                      {manualCount}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>

          {selectedItemId ? (
            <div className="lv-manual-clear-selected-wrap">
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                onClick={handleClearSelected}
                data-testid="manual-clear-selected-btn"
              >
                Clear Placements for Selected
              </Button>
            </div>
          ) : null}

          {focusedCell ? (
            <div
              className="lv-manual-cell-inspector"
              data-testid="manual-cell-inspector"
            >
              <div className="lv-manual-cell-inspector__title">
                Cell ({focusedCell.row}, {focusedCell.col}) · {focusedCellTypeLabel}
              </div>
              {focusedCellPlacements.length === 0 ? (
                <div className="lv-manual-cell-inspector__empty">
                  No manual placements at this coordinate.
                </div>
              ) : (
                focusedCellPlacements.map((p) => (
                  <div
                    key={`${p.categoryId}-${p.itemId}-${p.row}-${p.col}-${p.index}`}
                    className="lv-manual-placement-row"
                  >
                    <span className="lv-manual-placement-row__label">
                      {p.itemId} ({p.categoryId})
                    </span>
                    <button
                      type="button"
                      className="lv-manual-remove-btn"
                      aria-label={`Remove ${p.itemId} at row ${p.row}, column ${p.col}`}
                      data-testid={`manual-remove-${p.categoryId}-${p.itemId}-${p.index}`}
                      onClick={() =>
                        handleRemoveSinglePlacement(
                          p.categoryId,
                          p.itemId,
                          p.row,
                          p.col
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
          ) : null}

          {/* Validation Panel */}
          <div
            className={[
              'lv-manual-validation-panel',
              validation.valid
                ? 'lv-manual-validation-panel--valid'
                : 'lv-manual-validation-panel--invalid',
            ].join(' ')}
          >
            <div className="lv-manual-validation-panel__status">
              {validation.valid ? 'STATUS: VALID' : 'STATUS: BLOCKED'}
            </div>
            {validation.errors.map((err, i) => (
              <div key={i} className="lv-manual-validation-panel__error">
                • {err}
              </div>
            ))}
            {validation.warnings.map((warn, i) => (
              <div key={i} className="lv-manual-validation-panel__warning">
                • {warn}
              </div>
            ))}
          </div>
        </div>

        {/* Right Main: Maze Grid Viewport */}
        <div className="lv-manual-viewport">
          <div className="lv-manual-toolbar">
            <span className="lv-manual-toolbar__hint">
              {selectedItemId
                ? `Click or press Enter/Space on walkable cells to place: ${selectedItemId}`
                : 'Select an entity from the palette to begin manual placement'}
            </span>
            <div className="lv-manual-zoom-controls">
              <span className="lv-manual-zoom-label">Zoom:</span>
              <Button
                size="sm"
                variant="secondary"
                aria-label="Zoom out grid"
                onClick={() =>
                  setZoomLevel((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))
                }
              >
                -
              </Button>
              <span className="lv-manual-zoom-value">
                {Math.round(zoomLevel * 100)}%
              </span>
              <Button
                size="sm"
                variant="secondary"
                aria-label="Zoom in grid"
                onClick={() =>
                  setZoomLevel((z) => Math.min(2.0, +(z + 0.2).toFixed(1)))
                }
              >
                +
              </Button>
            </div>
          </div>

          <div className="lv-manual-legend" aria-label="Grid cell color legend">
            <span className="lv-manual-legend__item">
              <span className="lv-manual-legend__swatch lv-manual-legend__swatch--path" />
              Corridor
            </span>
            <span className="lv-manual-legend__item">
              <span className="lv-manual-legend__swatch lv-manual-legend__swatch--wall" />
              Wall
            </span>
            <span className="lv-manual-legend__item">
              <span className="lv-manual-legend__swatch lv-manual-legend__swatch--start" />
              Start (S)
            </span>
            <span className="lv-manual-legend__item">
              <span className="lv-manual-legend__swatch lv-manual-legend__swatch--exit" />
              Exit (E)
            </span>
            <span className="lv-manual-legend__item">
              <span className="lv-manual-legend__swatch lv-manual-legend__swatch--placed" />
              Manual Spawn
            </span>
          </div>

          {feedbackNotice ? (
            <div
              role="status"
              data-testid="manual-editor-feedback"
              className={[
                'lv-manual-feedback-banner',
                `lv-manual-feedback-banner--${feedbackNotice.type || 'info'}`,
              ].join(' ')}
            >
              {feedbackNotice.message}
            </div>
          ) : null}

          <div className="lv-manual-grid-scroll">
            {previewMaze ? (
              <div
                className="lv-manual-grid-canvas"
                role="grid"
                aria-label={`Maze placement grid, ${previewMaze.rows} rows by ${previewMaze.cols} columns`}
                style={{
                  gridTemplateColumns: `repeat(${previewMaze.cols}, ${cellPixelSize}px)`,
                }}
                data-testid="manual-maze-grid-canvas"
              >
                {previewMaze.grid.map((rowArr, r) =>
                  rowArr.map((cell, c) => {
                    const isStart =
                      previewMaze.start.row === r && previewMaze.start.col === c
                    const isExit =
                      previewMaze.exit.row === r && previewMaze.exit.col === c
                    const cellKey = `${r},${c}`
                    const placedList = placedItemsMap.get(cellKey) || []
                    const isWall = cell === CELL_TYPES.WALL
                    const isFocused =
                      Boolean(
                        focusedCell &&
                          focusedCell.row === r &&
                          focusedCell.col === c
                      )
                    const isEnemyBufferRestricted =
                      activeCategoryId === SANDBOX_CATEGORY_IDS.ENEMIES &&
                      !isWall &&
                      !isStart &&
                      Math.abs(r - previewMaze.start.row) +
                        Math.abs(c - previewMaze.start.col) <
                        3

                    const stateDesc = isStart
                      ? 'Start Elevator'
                      : isExit
                        ? 'Exit Gate'
                        : isWall
                          ? 'Solid Wall'
                          : isEnemyBufferRestricted
                            ? 'Walkable Corridor (Enemy safety buffer < 3 tiles)'
                            : 'Walkable Corridor'
                    const placedDesc = placedList.length
                      ? `, Placed: ${placedList.map((p) => p.itemId).join(', ')}`
                      : ''
                    const cellAriaLabel = `Row ${r}, Column ${c}: ${stateDesc}${placedDesc}`

                    const cellClasses = [
                      'lv-manual-grid-cell',
                      isWall
                        ? 'lv-manual-grid-cell--wall'
                        : 'lv-manual-grid-cell--path',
                      isStart ? 'lv-manual-grid-cell--start' : '',
                      isExit ? 'lv-manual-grid-cell--exit' : '',
                      placedList.length > 0 ? 'lv-manual-grid-cell--placed' : '',
                      isEnemyBufferRestricted && placedList.length === 0
                        ? 'lv-manual-grid-cell--restricted'
                        : '',
                      isFocused ? 'lv-manual-grid-cell--focused' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')

                    return (
                      <button
                        key={cellKey}
                        type="button"
                        className={cellClasses}
                        aria-label={cellAriaLabel}
                        aria-pressed={isFocused}
                        onClick={() => handleCellClick(r, c)}
                        title={`Row ${r}, Col ${c}${
                          isStart
                            ? ' [START]'
                            : isExit
                              ? ' [EXIT]'
                              : isEnemyBufferRestricted
                                ? ' [ENEMY SAFETY BUFFER < 3]'
                                : ''
                        }${
                          placedList.length
                            ? ` · ${placedList.map((p) => p.itemId).join(', ')}`
                            : ''
                        }`}
                        style={{
                          width: `${cellPixelSize}px`,
                          height: `${cellPixelSize}px`,
                        }}
                        data-cell-row={r}
                        data-cell-col={c}
                        data-focused={isFocused ? 'true' : undefined}
                      >
                        {isStart
                          ? 'S'
                          : isExit
                            ? 'E'
                            : placedList.length > 0
                              ? placedList.length
                              : ''}
                      </button>
                    )
                  })
                )}
              </div>
            ) : (
              <div className="lv-manual-grid-empty">
                Generating preview...
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="lv-manual-footer-actions">
            {typeof onBack === 'function' ? (
              <Button
                variant="secondary"
                size="md"
                onClick={onBack}
                data-testid="manual-editor-back-btn"
              >
                Back to Sandbox Settings
              </Button>
            ) : (
              <div />
            )}
            <Button
              variant="primary"
              size="lg"
              disabled={!validation.valid}
              onClick={handleLaunchFromManualEditor}
              data-testid="manual-editor-start-test-btn"
            >
              Start Test Level with Manual Placements
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
