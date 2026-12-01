import { createRoot } from 'react-dom/client';
import { parseFirebaseConfig } from './lib/firebaseConfig';
import './index.css';

const root = createRoot(document.getElementById('root')!);

async function start() {
  if (!parseFirebaseConfig(import.meta.env.VITE_FIREBASE_CONFIG)) {
    root.render(
      <main className="mx-auto max-w-xl p-8">
        <h1 className="text-2xl font-semibold">Video English</h1>
        <p className="mt-4">Kurulum tamamlandığında Türkçe altyazılarla İngilizce öğrenmeye başlayabilirsiniz.</p>
        <p lang="en" className="mt-3">The site owner needs to configure Firebase before learners can sign in.</p>
      </main>
    );
    return;
  }
  const [{ default: App }, { ErrorBoundary }] = await Promise.all([
    import('./App.tsx'),
    import('./components/ErrorBoundary.tsx'),
  ]);
  root.render(<ErrorBoundary><App /></ErrorBoundary>);
}

void start();
