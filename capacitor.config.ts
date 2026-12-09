import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.lumina.reader',
  appName: 'Lumina',
  webDir: 'dist',
  plugins: {
    // Keep global fetch patching disabled to avoid WebViewLocalServer gzip bug;
    // catalogApi.ts invokes CapacitorHttp.get() directly on native Android.
    CapacitorHttp: {
      enabled: false,
    },
  },
};

export default config;
