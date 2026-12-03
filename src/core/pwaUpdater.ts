export interface PwaUpdateState {
  supported: boolean;
  needRefresh: boolean;
  checking: boolean;
  updating: boolean;
  lastCheckedAt: number | null;
}

type Listener = () => void;

type RegisterSwFn = (options?: {
  immediate?: boolean;
  onNeedRefresh?: () => void;
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void;
  onRegisterError?: (error: unknown) => void;
}) => (reloadPage?: boolean) => Promise<void>;

let state: PwaUpdateState = {
  supported: false,
  needRefresh: false,
  checking: false,
  updating: false,
  lastCheckedAt: null,
};

let updateSwAction: ((reloadPage?: boolean) => Promise<void>) | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;
let lastAutoCheckAt = 0;
let initializedCleanup: (() => void) | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setState(patch: Partial<PwaUpdateState>): void {
  state = { ...state, ...patch };
  emit();
}

export function getPwaUpdateState(): PwaUpdateState {
  return state;
}

export function subscribePwaUpdate(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAppVersion(): string {
  const raw = typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : '1.0.0';
  return raw.startsWith('v') ? raw : `v${raw}`;
}

export function getAppBuildTime(): string {
  return typeof __APP_BUILD_TIME__ === 'string' ? __APP_BUILD_TIME__ : '';
}

export function initPwaUpdater(registerSw: RegisterSwFn): () => void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  if (initializedCleanup) {
    return initializedCleanup;
  }

  setState({ supported: true });

  updateSwAction = registerSw({
    immediate: true,
    onNeedRefresh() {
      setState({ needRefresh: true, checking: false, lastCheckedAt: Date.now() });
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      swRegistration = registration;
      if (registration.waiting) {
        setState({ needRefresh: true, lastCheckedAt: Date.now() });
      }
    },
    onRegisterError(err) {
      console.warn('PWA service worker registration failed:', err);
    },
  });

  // Automatically check for a newly deployed GitHub Pages build when returning to the app online
  const triggerQuietCheck = () => {
    if (document.visibilityState !== 'visible') return;
    if (!swRegistration || !navigator.onLine) return;
    const now = Date.now();
    if (now - lastAutoCheckAt < 60_000) return;
    lastAutoCheckAt = now;
    void swRegistration.update().catch(() => {});
  };

  document.addEventListener('visibilitychange', triggerQuietCheck);
  window.addEventListener('online', triggerQuietCheck);

  initializedCleanup = () => {
    document.removeEventListener('visibilitychange', triggerQuietCheck);
    window.removeEventListener('online', triggerQuietCheck);
    initializedCleanup = null;
  };
  return initializedCleanup;
}

export async function checkForPwaUpdate(): Promise<'update-available' | 'up-to-date' | 'unsupported'> {
  if (!state.supported || !swRegistration) {
    return 'unsupported';
  }
  if (state.needRefresh || swRegistration.waiting) {
    setState({ needRefresh: true, lastCheckedAt: Date.now() });
    return 'update-available';
  }

  setState({ checking: true });
  try {
    await swRegistration.update();

    // If a new worker started installing during update(), wait briefly for it to reach waiting/installed
    const installing = swRegistration.installing;
    if (installing && installing.state !== 'installed' && installing.state !== 'redundant') {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          window.clearTimeout(timeout);
          installing.removeEventListener('statechange', handleChange);
          resolve();
        };
        const timeout = window.setTimeout(finish, 6000);
        const handleChange = () => {
          if (installing.state === 'installed' || installing.state === 'redundant') {
            finish();
          }
        };
        installing.addEventListener('statechange', handleChange);
        if (installing.state === 'installed' || installing.state === 'redundant') {
          finish();
        }
      });
    }

    const hasUpdate = Boolean(state.needRefresh || swRegistration.waiting);
    setState({
      needRefresh: hasUpdate,
      checking: false,
      lastCheckedAt: Date.now(),
    });
    return hasUpdate ? 'update-available' : 'up-to-date';
  } catch (err) {
    setState({ checking: false, lastCheckedAt: Date.now() });
    throw err;
  }
}

export async function applyPwaUpdate(): Promise<void> {
  if (!updateSwAction) {
    window.location.reload();
    return;
  }
  setState({ updating: true });
  try {
    await updateSwAction(true);
    // Fallback if controllerchange does not fire within 4s (e.g. another tab already activated waiting SW)
    window.setTimeout(() => {
      if (state.updating) {
        window.location.reload();
      }
    }, 4000);
  } catch {
    setState({ updating: false });
    window.location.reload();
  }
}
