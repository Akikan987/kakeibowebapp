import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export const isHybridNative = () => Capacitor.isNativePlatform()
export const isHybridAndroid = () => Capacitor.getPlatform() === 'android'
export const APP_ORIGIN = 'https://app.kakeibodata.com'
export interface WidgetSnapshot {
  owner: string; monthTotal: number; nextDate: number | null; nextAmount: number
  updatedAt: number; lastSync: number; monthKey: string; state: 'current' | 'offline' | 'error'
}
export interface GmailPushState {
  configured: boolean
  permissionGranted: boolean
  enabled: boolean
  deviceId: string
  registrationId: string
  needsRefresh: boolean
}
export interface GmailPushBridge {
  getGmailPushStatus(options: { owner: string }): Promise<GmailPushState>
  prepareGmailPush(options: { owner: string }): Promise<{ deviceId: string; token: string; registrationId: string }>
  confirmGmailPush(options: { owner: string; deviceId: string; token: string; registrationId: string }): Promise<void>
  clearGmailPush(options: { owner: string; deviceId: string }): Promise<void>
}
interface DevicePlugin extends GmailPushBridge {
  addListener(event: 'gmailPushRefresh', callback: () => void): Promise<PluginListenerHandle>
  notificationCommand(options: { command: string; ids?: string[]; dark?: boolean; navigationSurface?: boolean }): Promise<unknown>
  setOwner(options: { owner: string }): Promise<void>
  confirmEntry(): Promise<void>
  clearPrivateData(): Promise<void>
  updateWidget(options: WidgetSnapshot): Promise<void>
  setWidgetPrivacy(options: { showAmounts: boolean }): Promise<void>
  getWidgetSettings(): Promise<{ showAmounts: boolean }>
}
export const KakeiboDevice = registerPlugin<DevicePlugin>('KakeiboDevice')
