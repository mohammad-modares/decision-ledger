import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Builds this Custom UI view into ./build (the directory the manifest
// resource points at). base './' keeps asset URLs relative so the
// iframe serves them from the Forge CDN.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'build', emptyOutDir: true },
});
