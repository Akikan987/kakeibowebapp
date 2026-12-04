import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  CssBaseline,
  ThemeProvider,
  createTheme,
  useMediaQuery,
} from '@mui/material'
import { glassBackdrop, glassSurface } from './glass'
import { designMotion, pressFeedback } from './design'
import { isAndroidNative, nativeNotificationCommand } from './native/notifications'

const BRAND_BLUE = '#0066CC'
const THEME_STORAGE_KEY = 'kakeibo.theme'
const LIGHT_BACKGROUND = '#F5F5F7'
const DARK_BACKGROUND = '#101418'

export type AppThemeMode = 'system' | 'light' | 'dark'

interface AppThemeContextValue {
  mode: AppThemeMode
  resolvedMode: 'light' | 'dark'
  setMode: (mode: AppThemeMode) => void
}

const AppThemeContext = createContext<AppThemeContextValue | null>(null)

const readThemeMode = (): AppThemeMode => {
  const saved = localStorage.getItem(THEME_STORAGE_KEY)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

export function useAppTheme() {
  const value = useContext(AppThemeContext)
  if (!value) throw new Error('AppThemeProvider がありません')
  return value
}

export function AppThemeProvider({ children }: { children: ReactNode }) {
  const prefersDarkMode = useMediaQuery('(prefers-color-scheme: dark)')
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [mode, setModeState] = useState<AppThemeMode>(readThemeMode)
  const resolvedMode =
    mode === 'system' ? (prefersDarkMode ? 'dark' : 'light') : mode
  const isDark = resolvedMode === 'dark'

  const setMode = (nextMode: AppThemeMode) => {
    setModeState(nextMode)
    if (nextMode === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
    else localStorage.setItem(THEME_STORAGE_KEY, nextMode)
  }

  useEffect(() => {
    const background = isDark ? DARK_BACKGROUND : LIGHT_BACKGROUND
    document
      .querySelector('#theme-color')
      ?.setAttribute('content', background)
    document.documentElement.style.colorScheme = resolvedMode
    document.documentElement.dataset.theme = resolvedMode
    document.documentElement.style.backgroundColor = background
    document.body.style.backgroundColor = background
    if (isAndroidNative()) void nativeNotificationCommand('appearance', { dark: isDark }).catch(() => { /* Older shells keep a safe dark fallback. */ })
  }, [isDark, resolvedMode])

  const theme = useMemo(
    () =>
      createTheme({
        palette: {
          mode: resolvedMode,
          primary: { main: isDark ? '#8ABBFF' : BRAND_BLUE, contrastText: isDark ? '#102238' : '#FFFFFF' },
          secondary: { main: '#625B71' },
          success: { main: isDark ? '#75CE91' : '#237B36' },
          error: { main: isDark ? '#FF8585' : '#C53333' },
          warning: { main: isDark ? '#FFBE70' : '#A85A00' },
          text: isDark ? { primary: '#F5F5F7', secondary: '#ABB2BC' } : { primary: '#1D1D1F', secondary: '#68686E' },
          background: isDark
            ? { default: DARK_BACKGROUND, paper: '#1C2026' }
            : { default: LIGHT_BACKGROUND, paper: '#FFFFFF' },
        },
        // Numeric sx radii are multiples of this value, not pixel values.
        shape: { borderRadius: 8 },
        transitions: {
          easing: { easeOut: designMotion.easeOut, easeInOut: designMotion.easeOut },
          duration: {
            shortest: reduceMotion ? 0 : 100,
            shorter: reduceMotion ? 0 : designMotion.pressMs,
            short: reduceMotion ? 0 : 150,
            standard: reduceMotion ? 0 : designMotion.enterMs,
            complex: reduceMotion ? 0 : 200,
            enteringScreen: reduceMotion ? 0 : designMotion.enterMs,
            leavingScreen: reduceMotion ? 0 : designMotion.exitMs,
          },
        },
        typography: {
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans JP", "Segoe UI", Roboto, sans-serif',
          h4: { fontSize: '2rem', fontWeight: 700, letterSpacing: '-0.035em', lineHeight: 1.2 },
          h5: { fontWeight: 700, letterSpacing: '-0.015em' },
          h6: { fontSize: '1.125rem', fontWeight: 600, letterSpacing: '-0.015em' },
          body1: { lineHeight: 1.65, letterSpacing: '0' },
          body2: { lineHeight: 1.65, letterSpacing: '0' },
          caption: { lineHeight: 1.65, letterSpacing: '0.01em' },
          subtitle2: { fontWeight: 600 },
          button: { fontWeight: 600, textTransform: 'none' },
          allVariants: { fontVariantNumeric: 'tabular-nums' },
        },
        components: {
          MuiButtonBase: {
            defaultProps: { disableRipple: true },
            styleOverrides: { root: { '&.Mui-focusVisible, &:focus-visible': { outline: '2px solid currentColor', outlineOffset: 3 } } },
          },
          MuiCssBaseline: {
            styleOverrides: {
              body: { isolation: 'isolate', '&::before': glassBackdrop(isDark) },
            },
          },
          MuiButton: {
            defaultProps: { disableElevation: true },
            styleOverrides: {
              root: ({ ownerState, theme }) => ({ ...pressFeedback(), minHeight: 48, borderRadius: 16, paddingInline: 20, lineHeight: 1.5, paddingBlock: 12, overflowWrap: 'anywhere', '@media (hover: none), (pointer: coarse)': { '&:hover': { backgroundColor: ownerState.variant === 'contained' ? theme.palette[ownerState.color && ownerState.color !== 'inherit' ? ownerState.color : 'primary'].main : 'transparent' } } }),
              contained: { backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,0.14), transparent)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.16)' },
            },
          },
          MuiCard: {
            defaultProps: { elevation: 0 },
            styleOverrides: {
              root: glassSurface(isDark),
            },
          },
          MuiCardContent: {
            styleOverrides: { root: { padding: 24, '&:last-child': { paddingBottom: 24 } } },
          },
          MuiIconButton: {
            styleOverrides: { root: { ...pressFeedback(), minWidth: 44, minHeight: 44, flexShrink: 0, '@media (hover: none), (pointer: coarse)': { '&:hover': { backgroundColor: 'transparent' } } } },
          },
          MuiListItemButton: {
            styleOverrides: { root: { ...pressFeedback(0.99), '@media (hover: none), (pointer: coarse)': { '&:hover': { backgroundColor: 'transparent' } }, '&:active': { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)' } } },
          },
          MuiBottomNavigationAction: {
            styleOverrides: {
              root: { ...pressFeedback(), transition: 'none', gap: 4, margin: '6px 2px', minHeight: 52, borderRadius: 24, '&.Mui-selected': { backgroundColor: isDark ? 'rgba(138,187,255,0.12)' : 'rgba(0,102,204,0.08)' }, '@media (prefers-reduced-motion: no-preference)': { transition: 'none' } },
              label: { fontSize: '0.6875rem', fontWeight: 500, '&.Mui-selected': { fontSize: '0.6875rem', fontWeight: 600 } },
            },
          },
          MuiDialog: {
            defaultProps: { transitionDuration: reduceMotion ? 0 : { enter: designMotion.enterMs, exit: designMotion.exitMs } },
            styleOverrides: { paper: { ...glassSurface(isDark), borderRadius: 28, overscrollBehavior: 'contain', '@media (max-width: 475px)': { margin: 'max(16px, env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) max(16px, env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px))', width: 'calc(100% - 32px)', maxWidth: 'calc(100% - 32px)', maxHeight: 'calc(100dvh - 32px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))' } } },
          },
          MuiDialogContent: {
            styleOverrides: { root: { overscrollBehavior: 'contain' } },
          },
          MuiMenu: {
            defaultProps: { transitionDuration: reduceMotion ? 0 : { enter: designMotion.enterMs, exit: designMotion.exitMs } },
          },
          MuiFab: {
            styleOverrides: { root: { ...pressFeedback(), border: '1px solid rgba(255,255,255,0.4)', backgroundImage: 'linear-gradient(145deg, rgba(255,255,255,0.24), transparent 65%)', boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.35), 0 6px 20px rgba(0,70,150,0.2)' } },
          },
          MuiTextField: {
            defaultProps: { size: 'medium', variant: 'outlined' },
          },
          MuiOutlinedInput: {
            styleOverrides: { root: { borderRadius: 16 }, input: { fontSize: 'max(1rem, 16px)' } },
          },
          MuiChip: {
            styleOverrides: { root: { borderRadius: 10, fontWeight: 600 } },
          },
        },
      }),
    [isDark, resolvedMode, reduceMotion],
  )

  return (
    <AppThemeContext.Provider value={{ mode, resolvedMode, setMode }}>
      <ThemeProvider theme={theme}>
        <CssBaseline enableColorScheme />
        {children}
      </ThemeProvider>
    </AppThemeContext.Provider>
  )
}
