import { defineConfig } from 'vite';

export default defineConfig({
  // Change 'face-cloud' to your actual GitHub repo name before deploying to Pages
  base: '/face-cloud/',
  optimizeDeps: {
    // MediaPipe ships pre-bundled WASM — skip Vite's bundler for this package
    exclude: ['@mediapipe/tasks-vision'],
  },
});
