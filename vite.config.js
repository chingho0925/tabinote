import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// base: './' 讓打包結果可放在 GitHub Pages 的子路徑（https://帳號.github.io/專案名/）
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        companion: fileURLToPath(new URL('./companion.html', import.meta.url))
      }
    }
  }
});

