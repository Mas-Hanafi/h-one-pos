/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_NEON_API_URL?: string;
  readonly VITE_NEON_REALTIME_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
