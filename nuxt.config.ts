// Stamped into the service worker's precache entry for '/' so the app shell
// refreshes on every deploy. With `revision: null`, Workbox pins the
// first-ever cached shell forever while each deploy purges the hashed chunks
// it references — the app then boots a stale shell pointing at 404'd JS and
// goes dead (this happened 2026-07-02).
const buildRevision = Date.now().toString(36)

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2024-04-03',
  devtools: { enabled: true },

  // Nuxt 4 inlines only component CSS by default; keep Nuxt 3's behaviour of
  // inlining the global CSS (Tailwind + Tufte + main.css) into the SSR HTML.
  features: { inlineStyles: true },

  // Juice design system tokens + shell first, then app prose/utility overrides.
  css: ['~/assets/css/juice.css', '~/assets/css/main.css'],

  app: {
    head: {
      title: 'The Reader',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'description', content: 'A calm reading room' },
        // viewport-fit=cover is required for env(safe-area-inset-*) to resolve
        // to non-zero on notched iPhones — the mobile BottomBar relies on it.
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'theme-color', content: '#0c0b0d' },
      ],
      link: [
        { rel: 'icon', type: 'image/png', href: '/favicon.png' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Roboto:ital,wght@0,300;0,400;0,500;1,300&display=swap',
        },
      ]
    }
  },

  modules: [
    '@nuxtjs/tailwindcss',
    '@vite-pwa/nuxt'
  ],

  nitro: {
    preset: 'cloudflare-module',
  },

  runtimeConfig: {
    sflApiUrl: '',  // NUXT_SFL_API_URL
    sflApiKey: '',  // NUXT_SFL_API_KEY
    tasteApiUrl: '', // NUXT_TASTE_API_URL — taste-maker base (highlight→quote mirror)
    tasteIngestKey: '', // NUXT_TASTE_INGEST_KEY (Worker secret; = taste-maker's TASTE_INGEST_KEY)
    ttsApiUrl: '',  // NUXT_TTS_API_URL (reader-tts on Sleeper)
    ttsApiKey: '',  // NUXT_TTS_API_KEY
    ekkoUrl: '',    // NUXT_EKKO_URL — ambient cross-store resurfacing
    ekkoKey: '',    // NUXT_EKKO_KEY (Worker secret)
    inviteCode: '', // NUXT_INVITE_CODE (Worker secret) — sign-up is closed while unset
    personalEmails: '', // NUXT_PERSONAL_EMAILS — accounts with SFL elevate/highlight-mirror/TTS
    cronKey: '', // NUXT_CRON_KEY (Worker secret) — auth for /api/internal/{sync-stale,sync-sources,rest-faded,discover-crawl,backfill-*}
    emailIngestKey: '', // NUXT_EMAIL_INGEST_KEY (Worker secret) — auth for /api/internal/email-ingest (reader-email Worker)
    emailDefaultAccount: '', // NUXT_EMAIL_DEFAULT_ACCOUNT — account that receives mail from senders who aren't registered users (direct newsletter subscriptions); unset ⇒ unknown senders bounce
    xClientId: '', // NUXT_X_CLIENT_ID — X OAuth2 app client id (link-your-X-account)
    xClientSecret: '', // NUXT_X_CLIENT_SECRET (Worker secret) — X OAuth2 app client secret
    redditClientId: '', // NUXT_REDDIT_CLIENT_ID — Reddit OAuth2 app client id (link-your-Reddit-account)
    redditClientSecret: '', // NUXT_REDDIT_CLIENT_SECRET (Worker secret) — Reddit OAuth2 app client secret
    typesafeApiKey: '', // NUXT_TYPESAFE_API_KEY (Worker secret) — TypeSafe Jev interest scoring (server/utils/interest.ts); unset ⇒ scoring fails soft (article.interest stays NULL)
    githubToken: '', // NUXT_GITHUB_TOKEN (optional Worker secret) — raises GitHub starred sync from 60 req/h shared IP to 5,000 req/h
  },

  typescript: {
    strict: false,
    typeCheck: false
  },


  pwa: {
    // 'prompt': the new service worker waits until the user taps Reload in
    // PwaUpdatePrompt (which is built for exactly this mode). 'autoUpdate'
    // skipWaiting()s mid-session, purging the running build's chunks out of
    // the precache under the open app.
    registerType: 'prompt',
    disable: false,
    manifest: {
      name: 'The Reader',
      short_name: 'Reader',
      description: 'A calm reading room',
      theme_color: '#0c0b0d',
      background_color: '#0c0b0d',
      icons: [
        {
          src: 'pwa-192x192.png',
          sizes: '192x192',
          type: 'image/png'
        },
        {
          src: 'pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png'
        },
        {
          src: 'pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any maskable'
        }
      ]
    },
    workbox: {
      // NO navigateFallback: with `'/'` the SW answered EVERY hard navigation
      // (refresh, deep link) with the precached home shell — whose SSR payload
      // says path '/' — and Nuxt initializes the router from payload.path, so
      // /comics, /shelf, or /article/… rendered the bare home deck instead.
      // Navigations go NetworkFirst below: online gets the real SSR page,
      // offline falls back to the last cached copy of that URL. '/' itself
      // stays precached, so a cold offline PWA launch still boots.
      navigateFallback: null,
      // The SSR'd shell changes every deploy — see buildRevision above.
      additionalManifestEntries: [
        { url: '/', revision: buildRevision }
      ],
      globPatterns: ['**/*.{js,css,html,png,svg,ico}'],
      // Workbox tests urlPattern regexes against the FULL request URL
      // (https://…), so path-anchored /^\/api\/…/ patterns never match.
      runtimeCaching: [
        {
          // Page navigations (the precache route claims '/' first). /api/ is
          // excluded so OAuth redirect dances are never cached.
          urlPattern: ({ request, url }: { request: Request; url: URL }) =>
            request.mode === 'navigate' && !url.pathname.startsWith('/api/'),
          handler: 'NetworkFirst',
          options: {
            cacheName: 'pages-cache',
            networkTimeoutSeconds: 5,
            expiration: {
              maxEntries: 50,
              maxAgeSeconds: 60 * 60 * 24 * 7 // 7 days
            },
            cacheableResponse: {
              statuses: [0, 200]
            }
          }
        },
        {
          urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/api/articles'),
          handler: 'NetworkFirst',
          options: {
            cacheName: 'api-articles-cache',
            networkTimeoutSeconds: 5,
            expiration: {
              maxEntries: 50,
              maxAgeSeconds: 60 * 60 * 24 // 24 hours
            },
            cacheableResponse: {
              statuses: [0, 200]
            }
          }
        },
        {
          urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/api/feeds'),
          handler: 'NetworkFirst',
          options: {
            cacheName: 'api-feeds-cache',
            networkTimeoutSeconds: 5,
            expiration: {
              maxEntries: 20,
              maxAgeSeconds: 60 * 60 * 24 // 24 hours
            },
            cacheableResponse: {
              statuses: [0, 200]
            }
          }
        }
      ]
    },
    client: {
      installPrompt: true,
      periodicSyncForUpdates: 3600 // Check for updates every hour
    },
    devOptions: {
      enabled: false,
      type: 'module'
    }
  },


  components: {
    dirs: [
      // Tufte shared primitives auto-imported WITHOUT a path prefix so they
      // are <MonoLabel>, <CardFrame>, etc. (NOT <TufteMonoLabel>).
      {
        path: '~/components/tufte',
        pathPrefix: false
      },
      {
        path: '~/components',
        pathPrefix: false
      }
    ]
  }
})
