import '@fontsource/chakra-petch/latin-400.css';
import '@fontsource/chakra-petch/latin-600.css';
import '@fontsource/chakra-petch/latin-700.css';
import './style.css';
import { App } from './ui/app';

try {
  const app = new App(document.getElementById('stage') as HTMLCanvasElement, document.getElementById('ui')!);
  if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
} catch (e) {
  console.error(e);
  document.getElementById('ui')!.innerHTML =
    '<div class="result"><h2>Could not start</h2><p>This game needs WebGL 2. Turn on hardware acceleration in your browser, or try another browser.</p></div>';
}
