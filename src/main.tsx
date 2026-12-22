import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setupIonicReact } from '@ionic/react'
import '@ionic/react/css/core.css'
import App from './App'
import { StoreProvider } from './store'
import { setupOffline } from './offline'
import { AppThemeProvider } from './theme'
import { ErrorBoundary } from './components/ErrorBoundary'
import './index.css'
import { isHybridNative } from './native/runtime'
import { BrowserNativeApproval, NativeIntegration } from './components/NativeIntegration'
import { ACCOUNT_KEY, openPageLedger, pageIsCurrent, restartLedgerPage } from './ledgerSession'

setupIonicReact({ mode: 'md', hardwareBackButton: false })

const root = createRoot(document.getElementById('root')!)
// Only in dev: no account store, auth requests, AI calls or service worker in this preview.
if (import.meta.env.DEV && new URLSearchParams(location.search).get('design-preview') === '1') {
  void import('./dev/DesignPreview').then(({ default: DesignPreview }) => {
    root.render(<StrictMode><AppThemeProvider><DesignPreview /></AppThemeProvider></StrictMode>)
  })
} else {
  if (!isHybridNative()) setupOffline()
  void openPageLedger().then((ready) => {
    if (!ready) return
    const verifySession = () => { if (!pageIsCurrent()) restartLedgerPage() }
    window.addEventListener('storage', event => { if (event.key === ACCOUNT_KEY || event.key === null) verifySession() })
    window.addEventListener('pageshow', verifySession)
    window.addEventListener('focus', verifySession)
    verifySession()
    if (!pageIsCurrent()) return
    root.render(
    <StrictMode>
      <ErrorBoundary><AppThemeProvider>
        <StoreProvider>
          <BrowserNativeApproval />
          <App />
          <NativeIntegration />
        </StoreProvider>
      </AppThemeProvider></ErrorBoundary>
    </StrictMode>,
    )
  }).catch(() => root.render(<main role="alert">端末の家計簿を開けませんでした。<button onClick={() => location.reload()}>再試行</button></main>))
}
