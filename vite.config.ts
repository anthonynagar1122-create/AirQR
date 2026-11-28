import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Accept both VITE_FIREBASE_* and FIREBASE_* names from Vercel. Only the public Firebase web config uses this prefix.
  envPrefix: ['VITE_', 'FIREBASE_'],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'],
          react: ['react', 'react-dom', 'react-router-dom'],
        },
      },
    },
  },
});
