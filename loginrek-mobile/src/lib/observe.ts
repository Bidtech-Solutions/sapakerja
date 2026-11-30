import type { ComponentType } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';

type ObserveModule = typeof import('expo-observe');

let observeModule: ObserveModule | null = null;

if (requireOptionalNativeModule('ExpoAppMetrics')) {
  try {
    // Dimuat hanya bila modul native ExpoAppMetrics tersedia (tidak ada di Expo Go / Web).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    observeModule = require('expo-observe') as ObserveModule;
  } catch {
    observeModule = null;
  }
}

const noopMarkInteractive = () => {};
const fallbackUseObserve = () => ({ markInteractive: noopMarkInteractive });

export function wrapObserveRoot<P extends Record<string, unknown>>(
  Component: ComponentType<P>,
): ComponentType<P> {
  return observeModule ? observeModule.ObserveRoot.wrap(Component) : Component;
}

export const useObserve = observeModule ? observeModule.useObserve : fallbackUseObserve;
