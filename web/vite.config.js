import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        planner: fileURLToPath(new URL('./index.html', import.meta.url)),
        checkpoint: fileURLToPath(new URL('./checkpoint.html', import.meta.url))
      }
    }
  }
});
