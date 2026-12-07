import { browser } from 'wxt/browser';
import { KeySection } from './KeySection';
import { ModelsSection } from './ModelsSection';
import { ShortcutSection } from './ShortcutSection';

export function App() {
  const version = browser.runtime.getManifest().version;
  return (
    <main class="page">
      <header class="page-header">
        <h1>Nib</h1>
        <p class="muted">Your writing assistant, powered by Claude. Version {version}.</p>
      </header>
      <KeySection />
      <ModelsSection />
      <ShortcutSection />
    </main>
  );
}
