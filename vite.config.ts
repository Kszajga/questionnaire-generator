import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [preact()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    // fejlesztéskor az API a wrangler dev-en fut (npm run dev:api)
    proxy: { '/api': 'http://localhost:8787' },
  },
});
