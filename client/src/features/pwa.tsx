import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {Box, Flex, MenuItem, Text} from '@chakra-ui/react';
import {Download} from 'react-feather';
import {navigate, Profile} from './api';
import {Action, ErrorNotice, SectionTitle} from './ui';
import {tones} from './palette';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
}
interface PwaState {
  online: boolean;
  installed: boolean;
  canInstall: boolean;
  updateReady: boolean;
  error: string | null;
  install(): Promise<void>;
  update(): void;
}
const PwaContext = React.createContext<PwaState | null>(null);
const usePwa = () => {
  const state = React.useContext(PwaContext);
  if (!state) throw new Error('PWA controls require PwaProvider');
  return state;
};
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches
  || Boolean((navigator as Navigator & {standalone?: boolean}).standalone);

export const PwaProvider = ({children}: {children: React.ReactNode}) => {
  const [online, setOnline] = React.useState(navigator.onLine);
  const [installed, setInstalled] = React.useState(isInstalled);
  const [prompt, setPrompt] = React.useState<InstallPrompt | null>(null);
  const [waiting, setWaiting] = React.useState<ServiceWorker | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const applying = React.useRef(false);
  React.useEffect(() => {
    const connection = () => setOnline(navigator.onLine);
    const capture = (event: Event) => {event.preventDefault(); setPrompt(event as InstallPrompt);};
    const installedApp = () => {setInstalled(true); setPrompt(null);};
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const displayChanged = () => setInstalled(isInstalled());
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', installedApp);
    displayMode.addEventListener('change', displayChanged);
    return () => {
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', installedApp);
      displayMode.removeEventListener('change', displayChanged);
    };
  }, []);
  React.useEffect(() => {
    // Development must stay free of persistent caches and stale source files.
    if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)) return;
    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    const cleanups: (() => void)[] = [];
    const controllerChanged = () => {
      if (applying.current) window.location.reload();
      else setWaiting(null); // Another tab updated; this tab is never reloaded automatically.
    };
    navigator.serviceWorker.addEventListener('controllerchange', controllerChanged);
    const checkForUpdate = () => {
      if (navigator.onLine && document.visibilityState === 'visible') registration?.update().catch(() => undefined);
    };
    navigator.serviceWorker.register('/sw.js', {scope: '/', updateViaCache: 'none'}).then(result => {
      if (disposed) return;
      registration = result;
      const noticeWaiting = () => {if (!disposed && result.waiting) setWaiting(result.waiting);};
      const watchInstall = () => {
        const worker = result.installing;
        if (!worker) return;
        worker.addEventListener('statechange', noticeWaiting);
        cleanups.push(() => worker.removeEventListener('statechange', noticeWaiting));
      };
      noticeWaiting(); watchInstall();
      result.addEventListener('updatefound', watchInstall);
      cleanups.push(() => result.removeEventListener('updatefound', watchInstall));
    }).catch(() => {if (!disposed && navigator.onLine) setError('App setup could not finish. Reload when connected to try again.');});
    document.addEventListener('visibilitychange', checkForUpdate);
    window.addEventListener('online', checkForUpdate);
    const interval = window.setInterval(checkForUpdate, 60 * 60 * 1000);
    return () => {
      disposed = true;
      cleanups.forEach(cleanup => cleanup());
      navigator.serviceWorker.removeEventListener('controllerchange', controllerChanged);
      document.removeEventListener('visibilitychange', checkForUpdate);
      window.removeEventListener('online', checkForUpdate);
      window.clearInterval(interval);
    };
  }, []);
  const install = async () => {
    if (!prompt) return;
    setError(null);
    try {
      await prompt.prompt();
      await prompt.userChoice;
      setPrompt(null);
    } catch {setPrompt(null); setError('Installation could not start. Try the install option in your browser menu.');}
  };
  const update = () => {
    if (!waiting || !navigator.onLine) return;
    applying.current = true;
    waiting.postMessage({type: 'ACTIVATE_UPDATE'});
  };
  return <PwaContext.Provider value={{online, installed, canInstall: Boolean(prompt) && !installed, updateReady: Boolean(waiting), error, install, update}}>{children}</PwaContext.Provider>;
};

export const PwaStatus = () => {
  const {online, updateReady, update} = usePwa();
  const profile = useQuery<Profile>({queryKey: ['profile'], enabled: false});
  const [route, setRoute] = React.useState(window.location.hash.slice(1) || '/workouts');
  React.useEffect(() => {
    const changed = () => setRoute(window.location.hash.slice(1) || '/workouts');
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  if (online && !updateReady) return null;
  // Only offer a reload on pages without editable form fields.
  const safeToUpdate = Boolean(profile.data) && (['/workouts', '/templates', '/progress'].includes(route) || /^\/workouts\/[a-f\d]{24}$/.test(route));
  return <Flex role='status' aria-label={online ? 'App update' : 'Connection status'} width='100%' align='center' justify='center' gap='3' wrap='wrap'
    px='4' py='3' bg='#0b1e2e' borderBottom='1px solid' borderColor={tones.border}>
    <Text color={tones.label} fontSize='sm'>{!online ? 'Offline · Workout edits stay on this device. Reconnect to save.'
      : safeToUpdate ? 'A new version is ready.' : 'Update ready · Return to Workouts to apply it after saving your changes.'}</Text>
    {online && updateReady && safeToUpdate && <Action size='sm' onClick={update}>Update app</Action>}
  </Flex>;
};

export const InstallMenuItem = () => {
  const {installed, canInstall, install} = usePwa();
  if (installed) return null;
  return <MenuItem bg='transparent' icon={<Download size={16} />} onClick={() => canInstall ? void install() : navigate('/settings')}>Install app</MenuItem>;
};

export const PhoneAppSettings = () => {
  const {installed, canInstall, install, error} = usePwa();
  return <Box mt='8' borderTop='1px solid' borderColor={tones.border} pt='7'>
    <SectionTitle>Phone app</SectionTitle>
    <Text color={tones.label} mt='3'>{installed ? 'Workout Tracker is running as an installed app.' : 'Add Workout Tracker to your home screen and open it in its own app window.'}</Text>
    {!installed && <>
      {canInstall ? <Action mt='4' leftIcon={<Download size={16} />} onClick={() => void install()}>Install Workout Tracker</Action>
        : <Text color={tones.muted} fontSize='sm' mt='3'>{!window.isSecureContext
          ? 'Open the HTTPS address to install the app.'
          : /iPad|iPhone|iPod/.test(navigator.userAgent) ? 'In Safari, tap Share, then Add to Home Screen.'
            : 'In Chrome or Samsung Internet, open the browser menu and choose Install app or Add to Home screen.'}</Text>}
    </>}
    <Text color={tones.muted} fontSize='sm' mt='3'>An internet connection is needed to load your history and save to your account. Workout edits are saved on this device while you log.</Text>
    {error && <ErrorNotice error={new Error(error)} />}
  </Box>;
};
