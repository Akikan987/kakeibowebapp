import { Component, type ReactNode } from 'react'
import { refreshAppShell } from '../offline'
import './ErrorBoundary.css'

/**
 * A rendering error must not leave a blank page. The recorded entries live in
 * IndexedDB, so showing the page again or reloading never loses them.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidUpdate(previous: { resetKey?: string }) {
    // Moving to another page is a natural way out of a broken one.
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <section className="error-recovery" role="alert">
      <h1>画面を表示できませんでした</h1>
      <p>記録した内容は端末に残っています。もう一度表示しても直らないときは、アプリを読み込み直してください。</p>
      <button type="button" onClick={() => this.setState({ failed: false })}>もう一度表示</button>
      <button type="button" onClick={() => {
        if (navigator.onLine) void refreshAppShell().catch(() => location.reload())
        else location.reload()
      }}>アプリを読み込み直す</button>
    </section>
  }
}
