// What the app is running on.

declare global {
  interface Window {
    Capacitor?: { isNativePlatform?: () => boolean };
  }
}

/** Inside the Android (or iOS) app built with Capacitor, rather than a browser tab. */
export const isNative = (): boolean => !!window.Capacitor?.isNativePlatform?.();

/** A phone or tablet: the main pointer is a finger. */
export const touchFirst = (): boolean => isNative() || (!!window.matchMedia?.('(pointer: coarse)').matches && navigator.maxTouchPoints > 0);
