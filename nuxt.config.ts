import { messages } from './utils/messages.js'

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  ssr: false,
  css: ['~/assets/main.css'],
  runtimeConfig: {
    coingeckoApiKey: '',
    coingeckoRequestsPerMinute: '',
    coingeckoApiPlan: '',
    solanaRpcUrl: '',
  },
  app: {
    head: {
      title: messages.en.pageTitle,
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: messages.en.intro },
        { name: 'theme-color', content: '#0b1220' },
      ],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
})
