import { App as CapApp } from '@capacitor/app';

type BackHandler = () => boolean;

const backHandlers: BackHandler[] = [];
let isListenerAttached = false;
let lastBackPressTime = 0;
let toastTimeout: ReturnType<typeof setTimeout> | null = null;

/**
 * Displays native-like toast when on root screen prompting double back to exit
 */
function showExitToast() {
  const existing = document.getElementById('lumina-exit-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id = 'lumina-exit-toast';
  toast.className =
    'fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] bg-stone-900/95 border border-stone-700/80 text-stone-200 text-xs font-medium px-4 py-2 rounded-full shadow-2xl backdrop-blur-md pointer-events-none transition-opacity duration-300 animate-fade-in flex items-center gap-2';
  toast.innerText = 'Presiona atrás de nuevo para salir';
  document.body.appendChild(toast);

  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 1900);
}

/**
 * Registers a back action handler in a LIFO (Last-In-First-Out) stack.
 * Returns an unregister cleanup function.
 */
export function registerBackHandler(handler: BackHandler): () => void {
  backHandlers.push(handler);

  if (!isListenerAttached) {
    isListenerAttached = true;

    // 1. Native Android hardware & gesture back button via Capacitor
    try {
      CapApp.addListener('backButton', () => {
        // Execute the topmost handler first
        for (let i = backHandlers.length - 1; i >= 0; i--) {
          const handled = backHandlers[i]();
          if (handled) {
            return;
          }
        }

        // If no handler consumed the back press, check double-back to exit
        const now = Date.now();
        if (now - lastBackPressTime < 2000) {
          CapApp.exitApp();
        } else {
          lastBackPressTime = now;
          showExitToast();
        }
      });
    } catch (e) {
      console.warn('Capacitor App backButton listener unavailable in this environment:', e);
    }

    // 2. Web popstate fallback for browser simulator & desktop previews
    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', () => {
        for (let i = backHandlers.length - 1; i >= 0; i--) {
          const handled = backHandlers[i]();
          if (handled) {
            return;
          }
        }
      });
    }
  }

  return () => {
    const idx = backHandlers.indexOf(handler);
    if (idx !== -1) {
      backHandlers.splice(idx, 1);
    }
  };
}

/**
 * Helper to push dummy history entry so web browser back gestures also trigger popstate
 */
export function pushNavigationEntry() {
  if (typeof window !== 'undefined' && window.history) {
    try {
      window.history.pushState({ luminaNav: Date.now() }, '');
    } catch {
      // ignore
    }
  }
}
