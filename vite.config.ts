import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const buildId = Date.now().toString(36)

function screenAssetManifest(): Plugin {
  const orderedScreens = ['AddScreen', 'ScheduleScreen', 'ListScreen', 'PlanningScreen', 'SplitScreen', 'SettingsScreen', 'PaymentsScreen']
  return {
    name: 'screen-asset-manifest',
    apply: 'build',
    generateBundle(_options, bundle) {
      const paths = orderedScreens.flatMap((name) => {
        const chunk = Object.values(bundle).find((entry) => entry.type === 'chunk' && entry.name === name && entry.isDynamicEntry)
        return chunk ? [chunk.fileName] : []
      })
      this.emitFile({ type: 'asset', fileName: 'screen-assets.json', source: JSON.stringify(paths) })
    },
  }
}

/**
 * @ionic/core/components/package.json declares `sideEffects: false`, but Vite reads only
 * the package root. Without this every Ionic control ships, used or not.
 */
function dropUnusedIonicControls(): Plugin {
  return {
    name: 'drop-unused-ionic-controls',
    apply: 'build',
    transform(_code, id) {
      return /\/@ionic\/core\/components\/[^/]+\.js$/.test(id.replaceAll('\\', '/')) ? { moduleSideEffects: false } : null
    },
  }
}

export default defineConfig(({ mode }) => ({
  publicDir: mode === 'native' ? false : 'public',
  define: {
    __APP_BUILD_ID__: JSON.stringify(buildId),
  },
  build: {
    rollupOptions: {
      output: {
        // アプリ更新のたびに巨大な共通ライブラリを取り直さないよう分離する
        manualChunks(id) {
          const path = id.replaceAll('\\', '/')
          if (!path.includes('/node_modules/')) return undefined
          if (
            path.includes('/node_modules/react/') ||
            path.includes('/node_modules/react-dom/') ||
            path.includes('/node_modules/react-is/') ||
            path.includes('/node_modules/scheduler/')
          ) return 'react-vendor'
          if (
            path.includes('/node_modules/@mui/') ||
            path.includes('/node_modules/@emotion/')
          ) return 'mui-vendor'
          if (path.includes('/node_modules/dexie/')) return 'storage-vendor'
          // Keep Ionic's optional platform helpers and screen controls lazy.
          if (
            path.includes('/node_modules/@ionic/') ||
            path.includes('/node_modules/@stencil/') ||
            path.includes('/node_modules/ionicons/')
          ) return undefined
          return 'vendor'
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    dropUnusedIonicControls(),
    screenAssetManifest(),
    VitePWA({
      disable: mode === 'native',
      // Cloudflareに古いsw.jsが残っても、ビルド固有URLで必ず新版を確認する
      injectRegister: false,
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: '家計簿',
        short_name: '家計簿',
        description: '収入と支出を記録して、割り勘もできる家計簿アプリ',
        lang: 'ja',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#091324',
        // 一部のAndroid WebAPKはHTML側のtheme-color更新を反映しないため、
        // 読めない白文字にならないダーク色を安全なフォールバックにする。
        // 対応端末ではindex.htmlのtheme-colorが選択中のテーマに上書きする。
        theme_color: '#091324',
        shortcuts: [
          {
            name: '支出を追加',
            short_name: '支出',
            description: '支出入力画面を直接開きます',
            url: '/?shortcut=add-expense',
          },
          {
            name: '収入を追加',
            short_name: '収入',
            description: '収入入力画面を直接開きます',
            url: '/?shortcut=add-income',
          },
          {
            name: '引き落とし予定',
            short_name: '引き落とし',
            description: 'カードの引き落とし予定を確認します',
            url: '/?shortcut=withdrawals',
          },
        ],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // 旧版を使う画面が閉じたら、ブラウザが待機中の新版を有効にする。
        skipWaiting: false,
        clientsClaim: false,
        importScripts: ['/push-events.js'],
        // アプリ本体（HTML/JS/CSS/アイコン）を端末に保存し、サーバーが止まっていても起動できるようにする
        globPatterns: ['**/*.{js,css,html,svg,png,webp}'],
        // manifestはプラグインが改訂番号付きで追加するため、globでの重複登録を避ける
        globIgnores: ['pr/**/*', 'downloads/**/*', '.well-known/**/*', 'og.png', 'manifest.webmanifest'],
        // 未知のURLは index.html を返す（SPA）。ただしAPIは除く。
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [
          /^\/(auth|sync|users|ocr|health|integrations|docs|openapi\.json)/,
          /^\/pr(?:\/|$)/,
          /^\/(?:downloads|\.well-known)(?:\/|$)/,
        ],
        // APIはキャッシュせず必ずサーバーへ（データの正はサーバーとIndexedDB）
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /^\/(auth|sync|users|ocr|health|integrations)(?:\/|$)/.test(url.pathname),
            handler: 'NetworkOnly',
          },
        ],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  server: {
    // 開発時は API を自宅サーバーへ転送（本番は同一オリジンなので不要）
    proxy: {
      '/auth': 'http://localhost:8000',
      '/sync': 'http://localhost:8000',
      '/users': 'http://localhost:8000',
      '/ocr': 'http://localhost:8000',
      '/health': 'http://localhost:8000',
      '/integrations': 'http://localhost:8000',
    },
  },
}))
