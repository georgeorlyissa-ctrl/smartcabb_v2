/**
 * 🛰️ Géolocalisation chauffeur en arrière-plan (iOS natif).
 *
 * Plugin Capacitor local `BackgroundLocation` (Swift/CLLocationManager) chargé
 * uniquement dans l'app iOS. Sur Android et web, les fonctions sont des no-op
 * (le suivi existant via PreciseGPSTracker / Geolocation reste inchangé).
 */
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface BackgroundLocationStartOptions {
  driverId: string;
  accessToken: string;
  apiBaseUrl: string;
  minIntervalMs?: number;
  minDistanceMeters?: number;
}

export interface BackgroundLocationUpdate {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
}

export interface BackgroundLocationPlugin {
  start(options: BackgroundLocationStartOptions): Promise<{ started: boolean }>;
  stop(): Promise<void>;
  updateToken(options: { accessToken: string }): Promise<void>;
  isRunning(): Promise<{ running: boolean }>;
  checkPermissions(): Promise<{ location: string; background: string }>;
  requestPermissions(): Promise<{ location: string; background: string }>;
  addListener(
    eventName: 'locationUpdate',
    listenerFunc: (data: BackgroundLocationUpdate) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'locationError' | 'uploadError',
    listenerFunc: (data: Record<string, unknown>) => void,
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

const BackgroundLocation = registerPlugin<BackgroundLocationPlugin>('BackgroundLocation');

/** Vrai uniquement dans l'app iOS native (pas web, pas Android). */
export function isIOSNativePlatform(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const cap = (window as any).Capacitor;
    return !!cap?.isNativePlatform?.() && cap?.getPlatform?.() === 'ios';
  } catch {
    return false;
  }
}

export async function startDriverBackgroundLocation(
  options: BackgroundLocationStartOptions,
): Promise<boolean> {
  if (!isIOSNativePlatform()) return false;
  try {
    const result = await BackgroundLocation.start(options);
    return !!result?.started;
  } catch (error) {
    console.warn('⚠️ [BACKGROUND LOCATION] Démarrage impossible:', error);
    return false;
  }
}

export async function stopDriverBackgroundLocation(): Promise<void> {
  if (!isIOSNativePlatform()) return;
  try {
    await BackgroundLocation.stop();
  } catch (error) {
    console.warn('⚠️ [BACKGROUND LOCATION] Arrêt impossible:', error);
  }
}

export async function updateDriverBackgroundLocationToken(accessToken: string): Promise<void> {
  if (!isIOSNativePlatform()) return;
  try {
    await BackgroundLocation.updateToken({ accessToken });
  } catch (error) {
    console.warn('⚠️ [BACKGROUND LOCATION] Mise à jour du jeton impossible:', error);
  }
}

export function addBackgroundLocationListener(
  eventName: 'locationUpdate',
  listenerFunc: (data: BackgroundLocationUpdate) => void,
): Promise<PluginListenerHandle> | null;
export function addBackgroundLocationListener(
  eventName: 'locationError' | 'uploadError',
  listenerFunc: (data: Record<string, unknown>) => void,
): Promise<PluginListenerHandle> | null;
export function addBackgroundLocationListener(
  eventName: 'locationUpdate' | 'locationError' | 'uploadError',
  listenerFunc: (data: any) => void,
): Promise<PluginListenerHandle> | null {
  if (!isIOSNativePlatform()) return null;
  return (BackgroundLocation.addListener as (
    event: string,
    cb: (data: any) => void,
  ) => Promise<PluginListenerHandle>)(eventName, listenerFunc);
}
