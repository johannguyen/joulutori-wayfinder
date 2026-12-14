import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        game: fileURLToPath(new URL('./index.html', import.meta.url)),
        map: fileURLToPath(new URL('./game.html', import.meta.url)),
        planner: fileURLToPath(new URL('./planner.html', import.meta.url)),
        giftAdmin: fileURLToPath(new URL('./gift-admin.html', import.meta.url)),
        checkpoint: fileURLToPath(new URL('./checkpoint.html', import.meta.url))
      }
    }
  }
});
