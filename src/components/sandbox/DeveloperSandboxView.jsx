import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import Button from '../common/Button.jsx'
import LazyChunkBoundary from '../common/LazyChunkBoundary.jsx'
import ToggleSwitch from '../common/ToggleSwitch.jsx'

const ManualGridEditorModal = lazy(() => import('./ManualGridEditorModal.jsx'))
import {
  QUANTITY_INELIGIBLE_ENVIRONMENTAL_TYPES,
  SANDBOX_CATEGORIES,
  SANDBOX_CATEGORY_IDS,
  SANDBOX_GLOBAL_LIMITS,
  SANDBOX_PRESETS,
  applySandboxPreset,
  createDefaultSandboxConfig,
  exportSandboxConfigJson,
  getItemQuantityLimits,
  getSandboxConfigSummary,
  getSandboxExportFilename,
  getSupportedPlacementPreferences,
  isItemQuantityEligible,
  isSandboxItemEnabled,
  resetSandboxConfig,
  setCategoryAllEnabled,
  setItemPlacementPreference,
  setItemQuantity,
  setSandboxAllowFallback,
  setSandboxSeed,
  toggleSandboxItem,
  validateSandboxConfig,
  validateSandboxSeedInput,
} from '../../game/sandbox/sandboxConfig.js'
import {
  generateSandboxPreviewMaze,
  getActiveManualPlacementCount,
  validateAllManualPlacementsAgainstTopology,
  validateCompleteImportedSandboxConfig,
} from '../../game/sandbox/sandboxTopology.js'
import { generateFreshBaseSeed } from '../../game/engine/gameReducer.js'

function groupItemsBySubGroup(items = []) {
  const order = []
  const grouped = new Map()
  for (const item of items) {
    const key = item.subGroup || 'General'
    if (!grouped.has(key)) {
      grouped.set(key, [])
      order.push(key)
    }
    grouped.get(key).push(item)
  }
  return order.map((title) => ({
    title,
    items: grouped.get(title),
  }))
}

export default function DeveloperSandboxView({
  sandboxConfig = null,
  onChangeConfig = null,
  onResetConfig = null,
  onStartTestLevel = null,
  onBack = null,
  initialCategory = SANDBOX_CATEGORY_IDS.HAZARDS,
  initialShowManualEditor = false,
  initialFocusCoord = null,
  initialPreviewSeed = null,
  onConsumeInitialFocus = null,
}) {
  const [internalConfig, setInternalConfig] = useState(() =>
    createDefaultSandboxConfig()
  )
  const [activeCategory, setActiveCategory] = useState(() => {
    if (
      initialFocusCoord?.categoryId &&
      SANDBOX_CATEGORIES.some((c) => c.id === initialFocusCoord.categoryId)
    ) {
      return initialFocusCoord.categoryId
    }
    const valid = SANDBOX_CATEGORIES.some((c) => c.id === initialCategory)
    return valid ? initialCategory : SANDBOX_CATEGORY_IDS.HAZARDS
  })
  const [statusNotices, setStatusNotices] = useState([])
  const [showManualEditor, setShowManualEditor] = useState(false)
  const [manualFocusCoord, setManualFocusCoord] = useState(null)
  const [seedDraft, setSeedDraft] = useState(null)
  const [seedValidationError, setSeedValidationError] = useState(null)
  const [showJsonPanel, setShowJsonPanel] = useState(false)
  const [jsonText, setJsonText] = useState('')
  const [isJsonDirty, setIsJsonDirty] = useState(false)
  const [jsonFeedback, setJsonFeedback] = useState(null)
  const [pendingImport, setPendingImport] = useState(null)
  const jsonTextareaRef = useRef(null)
  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!pendingImport || typeof window === 'undefined') return undefined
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
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation?.()
      setPendingImport(null)
      setJsonFeedback({
        type: 'info',
        messages: ['Import cancelled; current Sandbox configuration was preserved.'],
      })
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [pendingImport])

  const isManualEditorOpen =
    showManualEditor || Boolean(initialShowManualEditor) || Boolean(initialFocusCoord)
  const activeFocusCoord = manualFocusCoord || initialFocusCoord || null

  const effectiveConfig = sandboxConfig || internalConfig
  const validation = validateSandboxConfig(effectiveConfig)
  const normalizedConfig = validation.config
  const summary = getSandboxConfigSummary(normalizedConfig)

  const activeManualCount = useMemo(
    () => getActiveManualPlacementCount(normalizedConfig),
    [normalizedConfig]
  )

  const topologyValidation = useMemo(() => {
    if (
      activeManualCount === 0 ||
      !Number.isInteger(normalizedConfig.seed) ||
      normalizedConfig.seed <= 0
    ) {
      return { valid: true, invalidPlacements: [], errors: [] }
    }
    try {
      const maze = generateSandboxPreviewMaze(normalizedConfig, normalizedConfig.seed)
      return validateAllManualPlacementsAgainstTopology(maze, normalizedConfig)
    } catch {
      return { valid: true, invalidPlacements: [], errors: [] }
    }
  }, [activeManualCount, normalizedConfig])

  const combinedErrors = useMemo(
    () => Array.from(new Set([...validation.errors, ...topologyValidation.errors])),
    [validation.errors, topologyValidation.errors]
  )

  const combinedWarnings = useMemo(() => {
    const list = [...validation.warnings]
    if (
      activeManualCount > 0 &&
      (!Number.isInteger(normalizedConfig.seed) || normalizedConfig.seed <= 0)
    ) {
      list.push(
        'Manual placements are configured with Seed set to Auto; a random maze at launch may conflict with wall, corridor, or line-of-sight rules unless you lock a Deterministic Seed.'
      )
    }
    return list
  }, [validation.warnings, activeManualCount, normalizedConfig.seed])

  const isConfigValid = combinedErrors.length === 0 && !seedValidationError

  const activeCategoryMeta =
    SANDBOX_CATEGORIES.find((cat) => cat.id === activeCategory) ||
    SANDBOX_CATEGORIES[0]
  const activeSummary = summary.byCategory[activeCategoryMeta.id]
  const itemGroups = groupItemsBySubGroup(activeCategoryMeta.items)
  const activeCategoryCap =
    SANDBOX_GLOBAL_LIMITS.categoryCaps[activeCategoryMeta.id] ??
    SANDBOX_GLOBAL_LIMITS.maxTotalSpawnableEntities

  const commitConfigResult = (result, options = {}) => {
    const nextConfig = result?.config || result
    const notices = Array.isArray(result?.notices) ? result.notices : []
    if (!sandboxConfig) {
      setInternalConfig(nextConfig)
    }
    setStatusNotices(notices)
    setPendingImport(null)
    if (showJsonPanel && (!isJsonDirty || options.forceSyncJson)) {
      setJsonText(exportSandboxConfigJson(nextConfig))
      setIsJsonDirty(false)
    }
    onChangeConfig?.(nextConfig, notices)
  }

  const handleToggleItem = (categoryId, itemId, nextChecked) => {
    const result = toggleSandboxItem(
      normalizedConfig,
      categoryId,
      itemId,
      nextChecked
    )
    commitConfigResult(result)
  }

  const handleQuantityChange = (categoryId, itemId, rawVal) => {
    const result = setItemQuantity(
      normalizedConfig,
      categoryId,
      itemId,
      rawVal === '' || rawVal === null || rawVal === undefined ? null : Number(rawVal)
    )
    commitConfigResult(result)
  }

  const handleQuantityStep = (categoryId, itemId, currentQty, delta, limits) => {
    let nextQty
    if (currentQty === null || currentQty === undefined) {
      nextQty = delta > 0 ? Math.min(limits.max, Math.max(limits.min, 1)) : 0
    } else {
      nextQty = Math.max(limits.min, Math.min(limits.max, currentQty + delta))
    }
    const result = setItemQuantity(normalizedConfig, categoryId, itemId, nextQty)
    commitConfigResult(result)
  }

  const handlePreferenceChange = (categoryId, itemId, nextPref) => {
    const result = setItemPlacementPreference(
      normalizedConfig,
      categoryId,
      itemId,
      nextPref
    )
    commitConfigResult(result)
  }

  const handleToggleAllowFallback = (nextChecked) => {
    const result = setSandboxAllowFallback(normalizedConfig, nextChecked)
    commitConfigResult(result)
  }



  const handleSelectAllCategory = () => {
    const result = setCategoryAllEnabled(
      normalizedConfig,
      activeCategoryMeta.id,
      true
    )
    commitConfigResult(result)
  }

  const handleClearAllCategory = () => {
    const result = setCategoryAllEnabled(
      normalizedConfig,
      activeCategoryMeta.id,
      false
    )
    commitConfigResult(result)
  }

  const handleResetConfiguration = () => {
    const result = resetSandboxConfig()
    if (!sandboxConfig) {
      setInternalConfig(result.config)
    }
    setSeedDraft(null)
    setSeedValidationError(null)
    setStatusNotices([])
    setPendingImport(null)
    if (showJsonPanel) {
      setJsonText(exportSandboxConfigJson(result.config))
      setIsJsonDirty(false)
    }
    if (typeof onResetConfig === 'function') {
      onResetConfig(result.config)
    } else {
      onChangeConfig?.(result.config, [])
    }
  }

  const handleSeedInputChange = (rawVal) => {
    const seedCheck = validateSandboxSeedInput(rawVal)
    if (seedCheck.empty) {
      setSeedDraft(null)
      setSeedValidationError(null)
      commitConfigResult(setSandboxSeed(normalizedConfig, null))
      return
    }
    setSeedDraft(rawVal)
    if (!seedCheck.valid) {
      setSeedValidationError(seedCheck.error)
      return
    }
    const result = setSandboxSeed(normalizedConfig, seedCheck.seed)
    setSeedDraft(null)
    setSeedValidationError(null)
    commitConfigResult(result)
  }

  const handleRandomizeSeed = () => {
    const nextSeed = generateFreshBaseSeed(normalizedConfig.seed)
    setSeedDraft(null)
    setSeedValidationError(null)
    commitConfigResult(setSandboxSeed(normalizedConfig, nextSeed))
  }

  const handleClearSeed = () => {
    setSeedDraft(null)
    setSeedValidationError(null)
    commitConfigResult(setSandboxSeed(normalizedConfig, null))
  }

  const handleToggleJsonPanel = () => {
    setShowJsonPanel((prev) => {
      const nextOpen = !prev
      if (nextOpen && (!isJsonDirty || !jsonText.trim())) {
        setJsonText(exportSandboxConfigJson(normalizedConfig))
        setIsJsonDirty(false)
      }
      if (!nextOpen) {
        setPendingImport(null)
      }
      return nextOpen
    })
    setJsonFeedback(null)
  }

  const handleExportConfigJson = () => {
    const exported = exportSandboxConfigJson(normalizedConfig)
    setJsonText(exported)
    setIsJsonDirty(false)
    setPendingImport(null)
    setJsonFeedback({
      type: 'success',
      messages: ['Exported current Sandbox configuration to JSON preview.'],
    })
  }

  const handleDownloadConfigJson = () => {
    const exported = exportSandboxConfigJson(normalizedConfig)
    const filename = getSandboxExportFilename(normalizedConfig)
    if (!isJsonDirty) {
      setJsonText(exported)
    }

    try {
      if (
        typeof window === 'undefined' ||
        typeof document === 'undefined' ||
        typeof Blob === 'undefined' ||
        typeof URL === 'undefined' ||
        typeof URL.createObjectURL !== 'function'
      ) {
        throw new Error('File download APIs are unavailable in this browser context.')
      }
      const blob = new Blob([exported], { type: 'application/json;charset=utf-8' })
      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      setTimeout(() => {
        try {
          URL.revokeObjectURL(objectUrl)
        } catch {
          // Ignore URL revocation errors
        }
      }, 1000)

      setJsonFeedback({
        type: 'success',
        messages: [`Downloaded Sandbox configuration as "${filename}".`],
      })
    } catch {
      if (jsonTextareaRef.current) {
        jsonTextareaRef.current.focus()
        jsonTextareaRef.current.select()
      }
      setJsonFeedback({
        type: 'warning',
        messages: [
          'Automatic file download is unavailable in this browser context. Use "Copy JSON" to copy the exported configuration manually.',
        ],
      })
    }
  }

  const handleCopyJson = async () => {
    const payload =
      isJsonDirty && jsonText.trim()
        ? jsonText
        : exportSandboxConfigJson(normalizedConfig)
    if (!isJsonDirty || !jsonText.trim()) {
      setJsonText(payload)
      setIsJsonDirty(false)
    }

    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(payload)
        setJsonFeedback({
          type: 'success',
          messages: ['Copied Sandbox JSON configuration to clipboard.'],
        })
        return
      }
    } catch {
      // Fall through to manual selection fallback
    }

    if (jsonTextareaRef.current) {
      jsonTextareaRef.current.focus()
      jsonTextareaRef.current.select()
    }
    setJsonFeedback({
      type: 'warning',
      messages: [
        'Clipboard access is unavailable in this browser context. The JSON text has been selected for manual copy (Ctrl+C / Cmd+C).',
      ],
    })
  }

  const stageValidatedJsonImport = (rawPayload, sourceLabel) => {
    const result = validateCompleteImportedSandboxConfig(
      rawPayload,
      normalizedConfig
    )
    if (!result.success) {
      setPendingImport(null)
      setJsonFeedback({
        type: 'error',
        messages: result.errors,
      })
      return
    }

    const incomingSummary = getSandboxConfigSummary(result.config)
    setPendingImport({
      sourceLabel,
      config: result.config,
      summary: incomingSummary,
      warnings: Array.isArray(result.warnings) ? result.warnings : [],
      notices: Array.isArray(result.notices) ? result.notices : [],
    })
    setJsonFeedback({
      type: 'info',
      messages: [
        `Validated configuration from ${sourceLabel}. Review the summary below and confirm to apply.`,
      ],
    })
  }

  const handleImportFileChange = async (event) => {
    const input = event?.target
    const file = input?.files?.[0] || null
    if (input) {
      input.value = ''
    }
    if (!file) return

    const MAX_JSON_FILE_BYTES = 2 * 1024 * 1024
    if (file.size > MAX_JSON_FILE_BYTES) {
      setPendingImport(null)
      setJsonFeedback({
        type: 'error',
        messages: [
          `Selected file "${file.name}" exceeds the 2 MB Sandbox configuration size limit.`,
        ],
      })
      return
    }

    try {
      const fileText = await file.text()
      setJsonText(fileText)
      setIsJsonDirty(true)
      stageValidatedJsonImport(fileText, `file "${file.name}"`)
    } catch (err) {
      setPendingImport(null)
      setJsonFeedback({
        type: 'error',
        messages: [
          `Failed to read "${file.name}": ${err?.message || 'Unable to read file.'}`,
        ],
      })
    }
  }

  const handleApplyImportedJson = () => {
    stageValidatedJsonImport(jsonText, 'JSON payload')
  }

  const handleConfirmImport = () => {
    if (!pendingImport?.config) return
    const postValidation = validateSandboxConfig(pendingImport.config)
    if (!postValidation.valid) {
      setPendingImport(null)
      setJsonFeedback({
        type: 'error',
        messages: postValidation.errors,
      })
      return
    }

    const appliedNotices = pendingImport.notices
    const warningList = [
      ...pendingImport.warnings,
      ...(Array.isArray(postValidation.warnings) ? postValidation.warnings : []),
    ]
    const uniqueWarnings = Array.from(new Set(warningList))
    const nextConfig = postValidation.config

    setSeedDraft(null)
    setSeedValidationError(null)
    setPendingImport(null)
    commitConfigResult(
      {
        config: nextConfig,
        notices: appliedNotices,
      },
      { forceSyncJson: true }
    )

    const feedbackMessages = [
      `Imported and applied configuration (${
        nextConfig.seed ? `Seed: ${nextConfig.seed}` : 'Seed: Auto'
      }).`,
      ...uniqueWarnings,
    ]
    setJsonFeedback({
      type: uniqueWarnings.length > 0 ? 'warning' : 'success',
      messages: feedbackMessages,
    })
  }

  const handleCancelImport = () => {
    setPendingImport(null)
    setJsonFeedback({
      type: 'info',
      messages: ['Import cancelled; current Sandbox configuration was preserved.'],
    })
  }

  const handleStartTest = () => {
    if (!isConfigValid) return
    onStartTestLevel?.(normalizedConfig)
  }

  const handleApplyPreset = (presetId) => {
    setSeedDraft(null)
    setSeedValidationError(null)
    const result = applySandboxPreset(normalizedConfig, presetId)
    commitConfigResult(result)
  }

  if (isManualEditorOpen) {
    const focusKey = activeFocusCoord
      ? `${activeFocusCoord.row ?? 'x'}-${activeFocusCoord.col ?? 'x'}-${activeFocusCoord.itemId || ''}-${initialPreviewSeed ?? 'auto'}`
      : `default-${initialPreviewSeed ?? 'auto'}`
    return (
      <LazyChunkBoundary
        resetKey={focusKey}
        errorTitle="Unable to load Manual Grid Editor."
        onCancel={() => {
          setShowManualEditor(false)
          setManualFocusCoord(null)
          onConsumeInitialFocus?.()
        }}
        cancelLabel="Back to Sandbox"
      >
        <Suspense
          fallback={
            <div className="lv-sandbox-lazy-status" role="status">
              Loading Manual Grid Editor...
            </div>
          }
        >
          <ManualGridEditorModal
            key={focusKey}
            sandboxConfig={normalizedConfig}
            initialFocusCoord={activeFocusCoord}
            initialPreviewSeed={initialPreviewSeed}
            onChangeConfig={(nextConfig, notices) =>
              commitConfigResult({
                config: nextConfig,
                notices: Array.isArray(notices) ? notices : [],
              })
            }
            onStartTestLevel={onStartTestLevel}
            onBack={() => {
              setShowManualEditor(false)
              setManualFocusCoord(null)
              onConsumeInitialFocus?.()
            }}
          />
        </Suspense>
      </LazyChunkBoundary>
    )
  }

  return (
    <div className="lv-sandbox-view" data-testid="developer-sandbox-view">
      {/* Quick Presets Bar */}
      <div className="lv-sandbox-presets-bar" data-testid="sandbox-presets-bar">
        <span className="lv-sandbox-presets-label">
          Testing Presets
          {normalizedConfig.activePreset
            ? ` (${normalizedConfig.activePreset}${
                normalizedConfig.customModified ? ' · Modified' : ''
              })`
            : ''}
          :
        </span>
        <div className="lv-sandbox-presets-buttons">
          {SANDBOX_PRESETS.map((preset) => {
            const isActive =
              normalizedConfig.activePreset === preset.id &&
              !normalizedConfig.customModified
            return (
              <button
                key={preset.id}
                type="button"
                className={[
                  'lv-sandbox-preset-btn',
                  isActive ? 'active' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                data-testid={`sandbox-preset-${preset.id}`}
                aria-pressed={isActive}
                title={preset.description}
                onClick={() => handleApplyPreset(preset.id)}
              >
                {preset.label}
              </button>
            )
          })}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setManualFocusCoord(null)
              setShowManualEditor(true)
            }}
            data-testid="open-manual-grid-editor-btn"
          >
            Open Manual Grid Editor
          </Button>
        </div>
      </div>

      {/* Seed & JSON Configuration Import/Export Top Controls */}
      <div className="lv-sandbox-top-controls" data-testid="sandbox-top-controls">
        <div className="lv-sandbox-seed-bar" data-testid="sandbox-seed-bar">
          <div className="lv-sandbox-seed-group">
            <label htmlFor="sandbox-seed-input" className="lv-sandbox-presets-label">
              Deterministic Seed:
            </label>
            <input
              id="sandbox-seed-input"
              type="text"
              inputMode="numeric"
              className="lv-sandbox-seed-input"
              placeholder="Auto (Random)"
              aria-label="Deterministic Sandbox Seed"
              aria-invalid={Boolean(seedValidationError)}
              value={
                seedDraft !== null
                  ? seedDraft
                  : normalizedConfig.seed !== null && normalizedConfig.seed !== undefined
                    ? String(normalizedConfig.seed)
                    : ''
              }
              onChange={(e) => handleSeedInputChange(e.target.value)}
              data-testid="sandbox-seed-input"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={handleRandomizeSeed}
              data-testid="sandbox-randomize-seed-btn"
            >
              Randomize Seed
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={normalizedConfig.seed === null && seedDraft === null}
              onClick={handleClearSeed}
              data-testid="sandbox-clear-seed-btn"
            >
              Clear (Auto)
            </Button>
            <span className="lv-sandbox-preset-meta" data-testid="sandbox-seed-status">
              {normalizedConfig.seed
                ? `Locked: ${normalizedConfig.seed}`
                : 'Mode: Auto (Random on launch)'}
            </span>
          </div>

          <div className="lv-sandbox-seed-group">
            <Button
              variant="secondary"
              size="sm"
              aria-expanded={showJsonPanel}
              aria-controls="sandbox-json-config-panel"
              onClick={handleToggleJsonPanel}
              data-testid="sandbox-toggle-json-panel-btn"
            >
              {showJsonPanel ? 'Close JSON Panel' : 'Import / Export JSON'}
            </Button>
          </div>
        </div>

        {seedValidationError ? (
          <div
            className="lv-sandbox-alert lv-sandbox-alert--error"
            role="alert"
            data-testid="sandbox-seed-error"
          >
            <span>{seedValidationError}</span>
          </div>
        ) : null}

        {showJsonPanel ? (
          <div
            id="sandbox-json-config-panel"
            className="lv-sandbox-json-panel"
            data-testid="sandbox-json-panel"
          >
            <div className="lv-sandbox-json-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleExportConfigJson}
                data-testid="sandbox-export-json-btn"
              >
                Export Current Config
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleDownloadConfigJson}
                data-testid="sandbox-download-json-btn"
              >
                Download JSON File
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleCopyJson}
                data-testid="sandbox-copy-json-btn"
              >
                Copy JSON
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                data-testid="sandbox-import-file-btn"
              >
                Import JSON File
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="lv-sandbox-file-input"
                aria-label="Import Sandbox configuration JSON file"
                onChange={handleImportFileChange}
                data-testid="sandbox-import-file-input"
              />
              <Button
                variant="primary"
                size="sm"
                onClick={handleApplyImportedJson}
                data-testid="sandbox-apply-json-btn"
              >
                Apply Imported JSON
              </Button>
            </div>
            <label htmlFor="sandbox-json-textarea" className="lv-sandbox-preset-meta">
              Sandbox Configuration JSON Payload (Schema v{normalizedConfig.version} · Canonical Export / Import):
            </label>
            <textarea
              id="sandbox-json-textarea"
              ref={jsonTextareaRef}
              className="lv-sandbox-json-textarea"
              aria-label="Sandbox Configuration JSON"
              value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value)
                setIsJsonDirty(true)
                if (pendingImport) {
                  setPendingImport(null)
                }
              }}
              placeholder="Paste, import a .json file, or export Sandbox configuration JSON here..."
              data-testid="sandbox-json-textarea"
            />
            {pendingImport ? (
              <div
                className="lv-sandbox-import-confirm"
                role="alertdialog"
                aria-labelledby="sandbox-import-confirm-title"
                data-testid="sandbox-import-confirm-dialog"
              >
                <div className="lv-sandbox-import-confirm__header">
                  <h3
                    id="sandbox-import-confirm-title"
                    className="lv-sandbox-import-confirm__title"
                  >
                    Replace Current Sandbox Configuration?
                  </h3>
                  <p className="lv-sandbox-import-confirm__copy">
                    Applying <strong>{pendingImport.sourceLabel}</strong> will replace
                    your active Sandbox seed, entity settings, and manual coordinates.
                  </p>
                </div>
                <div className="lv-sandbox-import-confirm__stats">
                  <span>
                    Seed:{' '}
                    <strong>
                      {pendingImport.config.seed
                        ? `Locked (${pendingImport.config.seed})`
                        : 'Auto (Random on launch)'}
                    </strong>
                  </span>
                  <span>
                    Enabled:{' '}
                    <strong>
                      {pendingImport.summary.totalEnabled} /{' '}
                      {pendingImport.summary.totalItems}
                    </strong>
                  </span>
                  <span>
                    Explicit Spawns:{' '}
                    <strong>
                      {pendingImport.summary.totalConfiguredSpawnCount}
                    </strong>
                  </span>
                  <span>
                    Manual Coordinates:{' '}
                    <strong>{pendingImport.summary.manualPlacementCount}</strong>
                  </span>
                  <span>
                    Exit Gate:{' '}
                    <strong>
                      {pendingImport.summary.objectivesEnabled
                        ? 'Keycard Locked'
                        : 'Unlocked'}
                    </strong>
                  </span>
                </div>
                {pendingImport.warnings.length > 0 ? (
                  <div className="lv-sandbox-alert lv-sandbox-alert--warning">
                    {pendingImport.warnings.map((warn, idx) => (
                      <span key={idx}>{warn}</span>
                    ))}
                  </div>
                ) : null}
                <div className="lv-sandbox-import-confirm__actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleCancelImport}
                    data-testid="sandbox-import-cancel-btn"
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleConfirmImport}
                    data-testid="sandbox-import-confirm-btn"
                  >
                    Confirm &amp; Apply
                  </Button>
                </div>
              </div>
            ) : null}
            {jsonFeedback ? (
              <div
                className={[
                  'lv-sandbox-alert',
                  jsonFeedback.type === 'error'
                    ? 'lv-sandbox-alert--error'
                    : jsonFeedback.type === 'warning'
                      ? 'lv-sandbox-alert--warning'
                      : 'lv-sandbox-alert--notice',
                ].join(' ')}
                role={jsonFeedback.type === 'error' ? 'alert' : 'status'}
                data-testid="sandbox-json-feedback"
              >
                {jsonFeedback.messages.map((msg, idx) => (
                  <span key={idx}>{msg}</span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Distribution Strictness / Fallback Option */}
      <div className="lv-sandbox-options-bar" data-testid="sandbox-allow-fallback-row">
        <ToggleSwitch
          label="Allow Preference Fallback"
          description="When off (default), strict placement preferences fail transparently rather than placing instances on non-matching cells."
          checked={Boolean(normalizedConfig.allowPreferenceFallback)}
          testId="sandbox-allow-fallback-toggle"
          onChange={handleToggleAllowFallback}
        />
      </div>

      {/* Category Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Sandbox configuration categories"
        className="lv-sandbox-tabs"
        data-testid="sandbox-category-tabs"
      >
        {SANDBOX_CATEGORIES.map((cat) => {
          const isSelected = cat.id === activeCategoryMeta.id
          const catSummary = summary.byCategory[cat.id]
          return (
            <button
              key={cat.id}
              id={`sandbox-tab-${cat.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`sandbox-panel-${cat.id}`}
              className="lv-sandbox-tab"
              data-testid={`sandbox-tab-${cat.id}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              <span>{cat.shortLabel}</span>
              <span
                className="lv-sandbox-tab__count"
                data-testid={`sandbox-tab-count-${cat.id}`}
              >
                {catSummary.enabledCount}/{catSummary.totalCount}
              </span>
            </button>
          )
        })}
      </div>

      {/* Active Category Panel */}
      <section
        id={`sandbox-panel-${activeCategoryMeta.id}`}
        role="tabpanel"
        aria-labelledby={`sandbox-tab-${activeCategoryMeta.id}`}
        className="lv-sandbox-groups"
        data-testid={`sandbox-panel-${activeCategoryMeta.id}`}
      >
        <div className="lv-sandbox-section-bar">
          <div className="lv-sandbox-section-bar__copy">
            <h2 className="lv-sandbox-section-bar__title">
              {activeCategoryMeta.label}
            </h2>
            <p className="lv-sandbox-section-bar__desc">
              {activeCategoryMeta.description} (Explicit spawns:{' '}
              {activeSummary.explicitSpawnTotal} / {activeCategoryCap} cap · Manual:{' '}
              {activeSummary.manualSpawnTotal || 0})
            </p>
          </div>
          <div className="lv-sandbox-section-bar__actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={activeSummary.allSelected}
              onClick={handleSelectAllCategory}
              data-testid="sandbox-select-all-btn"
            >
              Select All
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={activeSummary.noneSelected}
              onClick={handleClearAllCategory}
              data-testid="sandbox-clear-all-btn"
            >
              Clear All
            </Button>
          </div>
        </div>

        {itemGroups.map((group) => {
          const enabledInGroup = group.items.filter((item) =>
            isSandboxItemEnabled(
              normalizedConfig,
              activeCategoryMeta.id,
              item.id
            )
          ).length

          return (
            <div key={group.title} className="lv-sandbox-group">
              <div className="lv-sandbox-group__header">
                <h3 className="lv-sandbox-group__title">{group.title}</h3>
                <span className="lv-sandbox-group__count">
                  {enabledInGroup}/{group.items.length} enabled
                </span>
              </div>
              <div className="lv-sandbox-items-grid">
                {group.items.map((item) => {
                  const enabled = isSandboxItemEnabled(
                    normalizedConfig,
                    activeCategoryMeta.id,
                    item.id
                  )
                  const isEligible = isItemQuantityEligible(
                    activeCategoryMeta.id,
                    item.id
                  )
                  const itemEntry =
                    normalizedConfig?.categories?.[activeCategoryMeta.id]?.items?.[
                      item.id
                    ] || {}
                  const limits = isEligible
                    ? getItemQuantityLimits(activeCategoryMeta.id, item.id)
                    : null
                  const supportedPrefs = isEligible
                    ? getSupportedPlacementPreferences(activeCategoryMeta.id, item.id)
                    : []
                  const hasExplicitQty =
                    itemEntry.quantity !== null && itemEntry.quantity !== undefined
                  const isZeroQuantity = hasExplicitQty && itemEntry.quantity === 0
                  const manualCount = Array.isArray(itemEntry.manualPlacements)
                    ? itemEntry.manualPlacements.length
                    : 0

                  return (
                    <div
                      key={item.id}
                      className={[
                        'lv-sandbox-item-card',
                        !enabled ? 'lv-sandbox-item-card--disabled' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-sandbox-item-id={item.id}
                    >
                      <ToggleSwitch
                        label={item.label}
                        description={item.description}
                        checked={enabled}
                        testId={`sandbox-toggle-${activeCategoryMeta.id}-${item.id}`}
                        onChange={(checked) =>
                          handleToggleItem(
                            activeCategoryMeta.id,
                            item.id,
                            checked
                          )
                        }
                      />
                      {enabled ? (
                        !isEligible ? (
                          <div
                            className="lv-sandbox-item-ineligible-note"
                            data-testid={`sandbox-ineligible-${activeCategoryMeta.id}-${item.id}`}
                          >
                            <span className="lv-sandbox-ineligible-tag">Fixed System</span>
                            <span className="lv-sandbox-ineligible-desc">
                              {QUANTITY_INELIGIBLE_ENVIRONMENTAL_TYPES[item.id] ||
                                'Fixed architectural layer'}
                            </span>
                          </div>
                        ) : (
                          <div
                            className="lv-sandbox-item-controls"
                            data-testid={`sandbox-controls-${activeCategoryMeta.id}-${item.id}`}
                          >
                            <div className="lv-sandbox-qty-control">
                              <label htmlFor={`qty-${activeCategoryMeta.id}-${item.id}`}>
                                Qty:
                              </label>
                              <div className="lv-sandbox-qty-stepper">
                                <button
                                  type="button"
                                  className="lv-sandbox-step-btn"
                                  aria-label={`Decrease quantity for ${item.label}`}
                                  disabled={hasExplicitQty && itemEntry.quantity <= limits.min}
                                  data-testid={`sandbox-qty-dec-${activeCategoryMeta.id}-${item.id}`}
                                  onClick={() =>
                                    handleQuantityStep(
                                      activeCategoryMeta.id,
                                      item.id,
                                      itemEntry.quantity,
                                      -1,
                                      limits
                                    )
                                  }
                                >
                                  -
                                </button>
                                <input
                                  id={`qty-${activeCategoryMeta.id}-${item.id}`}
                                  type="number"
                                  min={limits.min}
                                  max={limits.max}
                                  value={hasExplicitQty ? itemEntry.quantity : ''}
                                  placeholder="Auto"
                                  data-testid={`sandbox-qty-${activeCategoryMeta.id}-${item.id}`}
                                  onChange={(e) =>
                                    handleQuantityChange(
                                      activeCategoryMeta.id,
                                      item.id,
                                      e.target.value
                                    )
                                  }
                                />
                                <button
                                  type="button"
                                  className="lv-sandbox-step-btn"
                                  aria-label={`Increase quantity for ${item.label}`}
                                  disabled={hasExplicitQty && itemEntry.quantity >= limits.max}
                                  data-testid={`sandbox-qty-inc-${activeCategoryMeta.id}-${item.id}`}
                                  onClick={() =>
                                    handleQuantityStep(
                                      activeCategoryMeta.id,
                                      item.id,
                                      itemEntry.quantity,
                                      1,
                                      limits
                                    )
                                  }
                                >
                                  +
                                </button>
                                {hasExplicitQty ? (
                                  <button
                                    type="button"
                                    className="lv-sandbox-auto-btn"
                                    title="Reset quantity to procedural Auto"
                                    data-testid={`sandbox-qty-auto-${activeCategoryMeta.id}-${item.id}`}
                                    onClick={() =>
                                      handleQuantityChange(
                                        activeCategoryMeta.id,
                                        item.id,
                                        null
                                      )
                                    }
                                  >
                                    Auto
                                  </button>
                                ) : null}
                              </div>
                              <span className="lv-sandbox-qty-limit">
                                {limits.min}-{limits.max}
                              </span>
                              {isZeroQuantity ? (
                                <span
                                  className="lv-sandbox-qty-zero-badge"
                                  data-testid={`sandbox-qty-zero-${activeCategoryMeta.id}-${item.id}`}
                                >
                                  Disabled (0)
                                </span>
                              ) : null}
                              {manualCount > 0 ? (
                                <span
                                  className="lv-sandbox-manual-badge"
                                  data-testid={`sandbox-manual-count-${activeCategoryMeta.id}-${item.id}`}
                                >
                                  Manual: {manualCount}
                                </span>
                              ) : null}
                            </div>

                            <div className="lv-sandbox-pref-control">
                              <label htmlFor={`pref-${activeCategoryMeta.id}-${item.id}`}>
                                Placement:
                              </label>
                              <select
                                id={`pref-${activeCategoryMeta.id}-${item.id}`}
                                value={itemEntry.placementPreference || 'auto'}
                                data-testid={`sandbox-pref-${activeCategoryMeta.id}-${item.id}`}
                                onChange={(e) =>
                                  handlePreferenceChange(
                                    activeCategoryMeta.id,
                                    item.id,
                                    e.target.value
                                  )
                                }
                              >
                                {supportedPrefs.map((pref) => (
                                  <option key={pref.id} value={pref.id}>
                                    {pref.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        )
                      ) : null}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </section>

      {/* Dependency / Validation Notices */}
      {statusNotices.length > 0 ? (
        <div
          className="lv-sandbox-alert lv-sandbox-alert--notice"
          role="status"
          data-testid="sandbox-dependency-notices"
        >
          {statusNotices.map((notice, idx) => (
            <span key={idx}>{notice}</span>
          ))}
        </div>
      ) : null}

      {combinedWarnings.length > 0 ? (
        <div
          className="lv-sandbox-alert lv-sandbox-alert--warning"
          role="status"
          data-testid="sandbox-validation-warnings"
        >
          {combinedWarnings.map((warning, idx) => (
            <span key={idx}>{warning}</span>
          ))}
        </div>
      ) : null}

      {combinedErrors.length > 0 ? (
        <div
          className="lv-sandbox-alert lv-sandbox-alert--error"
          role="alert"
          data-testid="sandbox-validation-errors"
        >
          {combinedErrors.map((err, idx) => (
            <span key={idx}>{err}</span>
          ))}
        </div>
      ) : null}

      {/* Current Configuration Summary */}
      <section
        className="lv-sandbox-summary"
        aria-label="Current Sandbox Configuration Summary"
        data-testid="sandbox-config-summary"
      >
        <div className="lv-sandbox-summary__header">
          <h3 className="lv-sandbox-summary__title">
            Active Sandbox Configuration
          </h3>
          <span
            className="lv-sandbox-summary__meta"
            data-testid="sandbox-summary-total"
          >
            Seed: {normalizedConfig.seed ?? 'Auto'} · {summary.totalEnabled} /{' '}
            {summary.totalItems} Enabled · Explicit Spawns:{' '}
            {summary.totalConfiguredSpawnCount} / {summary.globalSpawnLimit} · Manual:{' '}
            {summary.manualPlacementCount || 0} · Exit Gate:{' '}
            {summary.objectivesEnabled ? 'Keycard Locked' : 'Unlocked'}
          </span>
        </div>

        <div className="lv-sandbox-summary__grid">
          {SANDBOX_CATEGORIES.map((cat) => {
            const catSummary = summary.byCategory[cat.id]
            return (
              <div
                key={cat.id}
                className="lv-sandbox-summary__stat"
                data-testid={`sandbox-summary-${cat.id}`}
              >
                <span className="lv-sandbox-summary__stat-label">
                  {cat.shortLabel}
                </span>
                <span className="lv-sandbox-summary__stat-value">
                  {catSummary.enabledCount} / {catSummary.totalCount}
                </span>
                <span className="lv-sandbox-summary__stat-sub">
                  {catSummary.customQuantityCount} qty ({catSummary.explicitSpawnTotal}{' '}
                  spawns) · {catSummary.manualSpawnTotal || 0} manual
                </span>
              </div>
            )
          })}
        </div>

        <div className="lv-sandbox-footer">
          <div className="lv-sandbox-footer__left">
            <Button
              variant="secondary"
              size="md"
              onClick={handleResetConfiguration}
              data-testid="sandbox-reset-btn"
            >
              Reset Configuration
            </Button>
            {typeof onBack === 'function' ? (
              <Button
                variant="ghost"
                size="md"
                onClick={onBack}
                data-testid="sandbox-footer-back-btn"
              >
                Back to Main Menu
              </Button>
            ) : null}
          </div>
          <div className="lv-sandbox-footer__right">
            <Button
              variant="primary"
              size="lg"
              disabled={!isConfigValid}
              onClick={handleStartTest}
              data-testid="sandbox-start-test-btn"
            >
              Start Test Level
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}
