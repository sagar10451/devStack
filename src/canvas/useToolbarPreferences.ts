import { useEffect, useState } from 'react';

const preferencesUrl = '/__toolbar-preferences';
let pendingSave = Promise.resolve();

function savePreference(id: string, enabled: boolean): Promise<string[]> {
  // Keep edits in order even if the user switches chapters during a save.
  const result = pendingSave.then(async () => {
    const response = await fetch(preferencesUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, enabled }),
    });
    if (!response.ok) throw new Error('Could not save toolbar choices to the shared file.');
    const { hiddenTools } = await response.json() as { hiddenTools: string[] };
    return hiddenTools;
  });
  pendingSave = result.then(() => {}, () => {});
  return result;
}

export function useToolbarPreferences() {
  const [hiddenTools, setHiddenTools] = useState(() => new Set<string>());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void pendingSave.then(async () => {
      const response = await fetch(preferencesUrl, { cache: 'no-store', signal });
      if (!response.ok) throw new Error('Could not load toolbar choices from the shared file.');
      const { hiddenTools } = await response.json() as { hiddenTools: string[] };
      if (signal.aborted) return;
      setHiddenTools(new Set(hiddenTools));
      setReady(true);
    }).catch(() => {
      if (!signal.aborted) setError('Could not load toolbar choices from the shared file.');
    });
    return () => controller.abort();
  }, []);

  const setPreference = (id: string, enabled: boolean) => {
    if (!ready) return;
    void savePreference(id, enabled).then(ids => {
      setHiddenTools(new Set(ids));
      setError('');
    }).catch(error => setError((error as Error).message));
  };

  return { hiddenTools, setPreference, ready, error };
}
