import { Component } from 'react'
import Button from './Button.jsx'

/**
 * Lightweight React error boundary for lazy-loaded feature and 3D chunks.
 * Allows users to retry loading an async module without losing application state.
 */
export default class LazyChunkBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = {
      error: null,
      retryCount: 0,
    }
    this.handleRetry = this.handleRetry.bind(this)
  }

  static getDerivedStateFromError(error) {
    return {
      error: error || new Error('Unable to load module chunk.'),
    }
  }

  componentDidCatch(error) {
    this.props.onError?.(error)
  }

  componentDidUpdate(prevProps) {
    if (this.props.resetKey !== prevProps.resetKey && this.state.error) {
      this.setState({ error: null })
    }
  }

  handleRetry() {
    this.setState((prev) => ({
      error: null,
      retryCount: prev.retryCount + 1,
    }))
    this.props.onRetry?.()
  }

  render() {
    if (this.state.error) {
      if (typeof this.props.fallbackRender === 'function') {
        return this.props.fallbackRender({
          error: this.state.error,
          retry: this.handleRetry,
          retryCount: this.state.retryCount,
        })
      }

      return (
        <div className="lv-sandbox-lazy-status lv-sandbox-lazy-status--error" role="alert">
          <span>
            {this.props.errorTitle || 'Failed to load interface module.'}{' '}
            {this.state.error?.message || ''}
          </span>
          <div className="lv-sandbox-lazy-status__actions">
            <Button variant="primary" size="sm" onClick={this.handleRetry}>
              Retry
            </Button>
            {typeof this.props.onCancel === 'function' ? (
              <Button variant="secondary" size="sm" onClick={this.props.onCancel}>
                {this.props.cancelLabel || 'Back'}
              </Button>
            ) : null}
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
