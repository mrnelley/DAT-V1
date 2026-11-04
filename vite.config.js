import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (/\/(?:@mui|@emotion|react|react-dom|react-is|scheduler)\//.test(id)) return 'ui-vendor';
          if (id.includes('/@supabase/')) return 'data-client';
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
});
