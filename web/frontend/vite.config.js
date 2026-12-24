import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { configDefaults } from 'vitest/config';

export default defineConfig(() => ({
    build: {
      outDir: 'build',
      rollupOptions: {
        output: {
          manualChunks: (id) => {
            if (id.includes('react-dom') || id.includes('react/')) return 'vendor-react';
            if (id.includes('date-fns')) return 'vendor-date';
          },
        },
      },
      // three.js and the trip routes make the Globe chunk large, but App.tsx loads it lazily
      chunkSizeWarningLimit: 900,
    },
    plugins: [react()],
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: './src/setupTests.js', // Similar to CRA's setupTests.js
      exclude: [...configDefaults.exclude, 'node_modules/'], // Exclude node_modules from test runs
    },
}));
