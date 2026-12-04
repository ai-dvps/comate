// Sidecar entrypoint — this process always hosts the Comate sidecar API.
import { captureDeepSeekCredential } from './services/deepseek-runtime.js';

async function main(): Promise<void> {
  captureDeepSeekCredential();
  await import('./server-main.js');
}

main().catch((err) => {
  console.error('Fatal error during startup:', err);
  process.exit(1);
});
