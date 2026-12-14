import { defineConfig } from 'vite';

// base: './' 讓打包結果可放在 GitHub Pages 的子路徑（https://帳號.github.io/專案名/）
export default defineConfig({
  base: './',
  build: { target: 'es2020' }
});
