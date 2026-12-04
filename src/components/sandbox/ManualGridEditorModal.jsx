import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { CELL_TYPES } from '../../game/generation/mazeConfig.js'
import {
  DEFAULT_SANDBOX_PREVIEW_SEED,
  generateSandboxPreviewMaze,
  getActiveManualPlacementCount,
  getEnemySafetyZonesForMaze,
  resolveEffectiveSandboxSeed,
  validateAllManualPlacementsAgainstTopology,
  validateManualPlacementAgainstTopology,
} from '../../game/sandbox/sandboxTopology.js'

import { generateFreshBaseSeed } from '../../game/engine/gameReducer.js'

const MAX_UNDO_HISTORY = 50

export default function ManualGridEditorModal({
  sandboxConfig = null,
  onChangeConfig = null,
  onStartTestLevel = null,
  onBack = null,
  initialFocusCoord = null,
  initialPreviewSeed = null,
}) {
  const initialConfig = sandboxConfig || createDefaultSandboxConfig()
  const initialResolvedSeed =
    Number.isInteger(initialConfig?.seed) && initialConfig.seed > 0
      ? initialConfig.seed
      : Number.isInteger(initialPreviewSeed) && initialPreviewSeed > 0
        ? initialPreviewSeed
        : DEFAULT_SANDBOX_PREVIEW_SEED

  const [config, setConfig] = useState(initialConfig)
  const [previewSeed, setPreviewSeed] = useState(initialResolvedSeed)
  const [history, setHistory] = useState(() => [
    { config: initialConfig, previewSeed: initialResolvedSeed },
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

  const effectivePreviewSeed = resolveEffectiveSandboxSeed(config, previewSeed)

  const previewMaze = useMemo(() => {
    try {
      return generateSandboxPreviewMaze(config, effectivePreviewSeed)
    } catch {
      return null
    }
  }, [config, effectivePreviewSeed])

  const enemySafetyZones = useMemo(
    () => (previewMaze ? getEnemySafetyZonesForMaze(previewMaze) : null),
    [previewMaze]
  )

  const validation = useMemo(() => validateSandboxConfig(config), [config])

  const topologyValidation = useMemo(
    () => validateAllManualPlacementsAgainstTopology(previewMaze, config),
    [previewMaze, config]
  )

  const combinedErrors = useMemo(
    () => Array.from(new Set([...validation.errors, ...topologyValidation.errors])),
    [validation.errors, topologyValidation.errors]
  )

  const isEditorValid = combinedErrors.length === 0

  // Gather eligible manual placements for rendering & cell inspector.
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

  // Precompute topology restrictions per walkable cell for the active selection/category
  const restrictedCellMessages = useMemo(() => {
    const map = new Map()
    if (!previewMaze?.grid) return map

    const rows = previewMaze.rows ?? previewMaze.grid.length
    const cols = previewMaze.cols ?? previewMaze.grid[0]?.length ?? 0

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (previewMaze.grid[r]?.[c] !== CELL_TYPES.PATH) continue
        if (previewMaze.start.row === r && previewMaze.start.col === c) continue
        if (previewMaze.exit.row === r && previewMaze.exit.col === c) continue

        const cellKey = `${r},${c}`
        if (selectedItemId && isItemQuantityEligible(activeCategoryId, selectedItemId)) {
          const check = validateManualPlacementAgainstTopology(
            previewMaze,
            activeCategoryId,
            selectedItemId,
            r,
            c,
            {
              config,
              occupiedMap: placedItemsMap,
              enemySafetyZones,
              ignoreSameItem: true,
            }
          )
          if (!check.valid && check.reason !== 'entity_collision') {
            map.set(cellKey, check.message || check.reason)
          }
        } else if (
          activeCategoryId === SANDBOX_CATEGORY_IDS.ENEMIES &&
          enemySafetyZones?.allSafetyExclusions?.has(cellKey)
        ) {
          const manhattan =
            Math.abs(r - previewMaze.start.row) + Math.abs(c - previewMaze.start.col)
          map.set(
            cellKey,
            manhattan < 3
              ? 'Enemy safety buffer (< 3 tiles from start)'
              : 'Enemy start doorway / direct line-of-sight exclusion'
          )
        }
      }
    }

    return map
  }, [
    previewMaze,
    activeCategoryId,
    selectedItemId,
    config,
    placedItemsMap,
    enemySafetyZones,
  ])

  const handleBackToSandbox = useCallback(() => {
    if (
      (!Number.isInteger(config?.seed) || config.seed <= 0) &&
      getActiveManualPlacementCount(config) > 0
    ) {
      const seeded = setSandboxSeed(config, effectivePreviewSeed)
      if (seeded.valid) {
        setConfig(seeded.config)
        setPreviewSeed(effectivePreviewSeed)
        onChangeConfig?.(seeded.config, seeded.notices)
      }
    }
    onBack?.()
  }, [config, effectivePreviewSeed, onChangeConfig, onBack])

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
      handleBackToSandbox()
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [onBack, handleBackToSandbox])

  const commitConfig = (nextConfig, notices = [], nextSeedValue = previewSeed) => {
    const resolvedSeed =
      Number.isInteger(nextConfig?.seed) && nextConfig.seed > 0
        ? nextConfig.seed
        : nextSeedValue
    const nextSlice = history.slice(0, historyIndex + 1)
    nextSlice.push({ config: nextConfig, previewSeed: resolvedSeed })
    const bounded =
      nextSlice.length > MAX_UNDO_HISTORY
        ? nextSlice.slice(nextSlice.length - MAX_UNDO_HISTORY)
        : nextSlice
    setHistory(bounded)
    setHistoryIndex(bounded.length - 1)
    setConfig(nextConfig)
    setPreviewSeed(resolvedSeed)
    onChangeConfig?.(nextConfig, notices)
  }

  const handleUndo = () => {
    if (historyIndex > 0) {
      const prevEntry = history[historyIndex - 1]
      setHistoryIndex(historyIndex - 1)
      setConfig(prevEntry.config)
      setPreviewSeed(prevEntry.previewSeed)
      setFeedbackNotice({ type: 'info', message: 'Reverted last placement change.' })
      onChangeConfig?.(prevEntry.config, [])
    }
  }

  const handleRedo = () => {
    if (historyIndex < history.length - 1) {
      const nextEntry = history[historyIndex + 1]
      setHistoryIndex(historyIndex + 1)
      setConfig(nextEntry.config)
      setPreviewSeed(nextEntry.previewSeed)
      setFeedbackNotice({ type: 'info', message: 'Reapplied placement change.' })
      onChangeConfig?.(nextEntry.config, [])
    }
  }

  const handleNewPreviewSeed = () => {
    const nextSeed = generateFreshBaseSeed(effectivePreviewSeed)
    const seeded = setSandboxSeed(config, nextSeed)
    let invalidNotice = null
    try {
      const nextMaze = generateSandboxPreviewMaze(seeded.config, nextSeed)
      const nextTopology = validateAllManualPlacementsAgainstTopology(nextMaze, seeded.config)
      if (!nextTopology.valid) {
        invalidNotice = `Generated seed ${nextSeed}, but ${nextTopology.invalidPlacements.length} existing manual placement(s) conflict with the new maze topology.`
      }
    } catch {
      // Ignore preview generation failure here; main memo handles null gracefully
    }
    commitConfig(seeded.config, seeded.notices, nextSeed)
    setFeedbackNotice({
      type: invalidNotice ? 'warning' : 'info',
      message: invalidNotice || `Generated and locked new preview seed: ${nextSeed}.`,
    })
  }

  const handleCellClick = (row, col) => {
    setFocusedCell({ row, col })
    const cellKey = `${row},${col}`
    const placedAtCell = placedItemsMap.get(cellKey) || []
    const isWall = !previewMaze?.grid || previewMaze.grid[row]?.[col] !== CELL_TYPES.PATH
    const isStart = Boolean(
      previewMaze?.start && previewMaze.start.row === row && previewMaze.start.col === col
    )
    const isExit = Boolean(
      previewMaze?.exit && previewMaze.exit.row === row && previewMaze.exit.col === col
    )

    if (!selectedItemId) {
      if (placedAtCell.length > 0) {
        const hasInvalid = placedAtCell.some((p) =>
          topologyValidation.invalidKeys.has(`${p.categoryId}:${p.itemId}:${p.row},${p.col}`)
        )
        setFeedbackNotice({
          type: hasInvalid ? 'warning' : 'info',
          message: hasInvalid
            ? `Cell (${row}, ${col}) contains manual placement(s) incompatible with the current maze topology. Inspect or remove below.`
            : `Inspecting cell (${row}, ${col}). Select an entity from the palette to edit.`,
        })
      } else {
        setFeedbackNotice({
          type: isWall || isStart || isExit ? 'warning' : 'info',
          message: isWall
            ? `Cell (${row}, ${col}) is a wall — cannot place entities here.`
            : `Inspecting cell (${row}, ${col}). Select an entity from the palette to place one.`,
        })
      }
      return
    }

    // Allow toggling off an existing placement of the selected item even if a seed
    // change turned this cell into a wall or invalid coordinate.
    const hasSelectedAtCell = placedAtCell.some(
      (p) => p.categoryId === activeCategoryId && p.itemId === selectedItemId
    )
    if (hasSelectedAtCell) {
      const result = removeManualPlacement(config, activeCategoryId, selectedItemId, row, col)
      commitConfig(result.config, result.notices)
      setFeedbackNotice({
        type: 'info',
        message: `Removed manual ${selectedItemId} placement at (${row}, ${col}).`,
      })
      return
    }

    const check = validateManualPlacementAgainstTopology(
      previewMaze,
      activeCategoryId,
      selectedItemId,
      row,
      col,
      {
        config,
        occupiedMap: placedItemsMap,
        enemySafetyZones,
        ignoreSameItem: true,
      }
    )

    if (!check.valid) {
      const noticeType =
        check.reason === 'wall_cell' ||
        check.reason === 'start_cell' ||
        check.reason === 'exit_cell'
          ? 'warning'
          : 'error'
      setFeedbackNotice({
        type: noticeType,
        message: check.message,
      })
      return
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
    commitConfig(result.config, result.notices, effectivePreviewSeed)
    setFeedbackNotice({
      type: result.notices?.length ? 'warning' : 'success',
      message:
        result.notices?.[0] ||
        `Added manual placement for ${selectedItemId} at (${row}, ${col}).`,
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
    if (!isEditorValid) return
    let launchConfig = config
    if (!Number.isInteger(launchConfig?.seed) || launchConfig.seed <= 0) {
      const seeded = setSandboxSeed(launchConfig, effectivePreviewSeed)
      launchConfig = seeded.config
      commitConfig(launchConfig, seeded.notices, effectivePreviewSeed)
    }
    onStartTestLevel?.(launchConfig)
  }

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
                focusedCellPlacements.map((p) => {
                  const invalidEntry = topologyValidation.invalidPlacements.find(
                    (inv) =>
                      inv.categoryId === p.categoryId &&
                      inv.itemId === p.itemId &&
                      inv.row === p.row &&
                      inv.col === p.col
                  )
                  return (
                    <div
                      key={`${p.categoryId}-${p.itemId}-${p.row}-${p.col}-${p.index}`}
                      className={[
                        'lv-manual-placement-row',
                        invalidEntry ? 'lv-manual-placement-row--invalid' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <div className="lv-manual-placement-row__info">
                        <span className="lv-manual-placement-row__label">
                          {p.itemId} ({p.categoryId})
                        </span>
                        {invalidEntry ? (
                          <span className="lv-manual-placement-row__error">
                            Invalid: {invalidEntry.message}
                          </span>
                        ) : null}
                      </div>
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
                  )
                })
              )}
            </div>
          ) : null}

          {/* Validation Panel */}
          <div
            className={[
              'lv-manual-validation-panel',
              isEditorValid
                ? 'lv-manual-validation-panel--valid'
                : 'lv-manual-validation-panel--invalid',
            ].join(' ')}
            data-testid="manual-validation-panel"
          >
            <div className="lv-manual-validation-panel__status">
              {isEditorValid ? 'STATUS: VALID' : 'STATUS: BLOCKED'}
            </div>
            {combinedErrors.map((err, i) => (
              <div key={`err-${i}`} className="lv-manual-validation-panel__error">
                • {err}
              </div>
            ))}
            {validation.warnings.map((warn, i) => (
              <div key={`warn-${i}`} className="lv-manual-validation-panel__warning">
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
                ? `Click or press Enter/Space on valid walkable cells to place: ${selectedItemId}`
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
            <span className="lv-manual-legend__item">
              <span className="lv-manual-legend__swatch lv-manual-legend__swatch--restricted" />
              Restricted
            </span>
            <span className="lv-manual-legend__item">
              <span className="lv-manual-legend__swatch lv-manual-legend__swatch--invalid" />
              Topology Conflict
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
                    const isFocused = Boolean(
                      focusedCell &&
                        focusedCell.row === r &&
                        focusedCell.col === c
                    )
                    const restrictionMsg = restrictedCellMessages.get(cellKey) || null
                    const isCellRestricted = Boolean(
                      restrictionMsg && !isWall && !isStart && !isExit
                    )
                    const hasInvalidPlacement =
                      placedList.length > 0 &&
                      topologyValidation.invalidCellKeys.has(cellKey)

                    const stateDesc = isStart
                      ? 'Start Elevator'
                      : isExit
                        ? 'Exit Gate'
                        : isWall
                          ? 'Solid Wall'
                          : isCellRestricted
                            ? `Restricted (${restrictionMsg})`
                            : 'Walkable Corridor'
                    const placedDesc = placedList.length
                      ? `, Placed: ${placedList.map((p) => p.itemId).join(', ')}${
                          hasInvalidPlacement ? ' (Topology conflict)' : ''
                        }`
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
                      hasInvalidPlacement ? 'lv-manual-grid-cell--invalid' : '',
                      isCellRestricted && placedList.length === 0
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
                              : isCellRestricted
                                ? ` [RESTRICTED: ${restrictionMsg}]`
                                : ''
                        }${
                          placedList.length
                            ? ` · ${placedList.map((p) => p.itemId).join(', ')}`
                            : ''
                        }${hasInvalidPlacement ? ' [TOPOLOGY CONFLICT]' : ''}`}
                        style={{
                          width: `${cellPixelSize}px`,
                          height: `${cellPixelSize}px`,
                        }}
                        data-cell-row={r}
                        data-cell-col={c}
                        data-focused={isFocused ? 'true' : undefined}
                        data-invalid-placement={hasInvalidPlacement ? 'true' : undefined}
                      >
                        {isStart
                          ? 'S'
                          : isExit
                            ? 'E'
                            : placedList.length > 0
                              ? hasInvalidPlacement
                                ? '!'
                                : placedList.length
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
                onClick={handleBackToSandbox}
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
              disabled={!isEditorValid}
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
