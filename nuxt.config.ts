export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  devtools: { enabled: false },
  ssr: false,
  css: ['~/assets/main.css'],
  runtimeConfig: {
    coingeckoApiKey: process.env.COINGECKO_API_KEY || '',
    coingeckoApiPlan: process.env.COINGECKO_API_PLAN || 'pro',
    solanaRpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
  },
  app: {
    head: {
      title: 'ExitCheck — what your Solana wallet is really worth',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Your wallet shows a number. ExitCheck shows what you would actually get if you sold today, in plain language. Powered by CoinGecko API data on Solana.' },
        { name: 'theme-color', content: '#0b1220' },
      ],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
})
