import type { CapacitorConfig } from '@capacitor/cli';

// Android charge le site distant (comportement existant à ne pas modifier).
// iOS embarque les assets locaux (webDir) pour ne pas être un simple wrapper
// de site web (App Store Review Guideline 4.2) et éviter l'origine distante.
// Le script `npm run ios:sync` / le workflow iOS définissent SMARTCABB_TARGET=ios.
const isIOSBuild = process.env.SMARTCABB_TARGET === 'ios';

const config: CapacitorConfig = {
  appId: 'com.smartcabb.app',
  appName: 'SmartCabb',
  webDir: 'dist',
  ...(isIOSBuild
    ? {
        server: {
          iosScheme: 'capacitor',
          cleartext: false,
        },
      }
    : {
        server: {
          url: 'https://www.smartcabb.com/app/passenger?platform=apk',
          androidScheme: 'https',
          // Sécurité : l'app ne charge que du HTTPS (aucune ressource en clair).
          cleartext: false,
        },
      }),
  android: {
    buildOptions: {
      keystorePath: null,
      keystorePassword: null,
      keystoreAlias: null,
      keystoreAliasPassword: null,
    },
  },
  ios: {
    // Le socle web est embarqué : Capacitor copie `dist` dans App/App/public.
    contentInset: 'always',
  },
};

export default config;
