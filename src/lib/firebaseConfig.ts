// Firebase web settings are public. Keep the Gemini API key on the server.
export function parseFirebaseConfig(raw: string | undefined) {
  try {
    const config = JSON.parse(raw || '{}');
    if (['projectId', 'apiKey', 'appId', 'authDomain'].every(
      (key) => typeof config?.[key] === 'string' && config[key].trim()
    )) {
      return config as {
        projectId: string;
        apiKey: string;
        appId: string;
        authDomain: string;
        firestoreDatabaseId?: string;
      };
    }
  } catch {
    return null;
  }
  return null;
}
