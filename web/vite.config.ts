import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { compression } from 'vite-plugin-compression2';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    compression({ algorithms: ['gzip', 'brotliCompress'], exclude: [/\.(png|jpg|webp)$/] }),
  ],
  server: { proxy: { '/api': 'http://localhost:8093' } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('shaka-player')) return 'shaka';
          if (id.includes('node_modules')) return 'vendor';
        },
      },
    },
  },
});
