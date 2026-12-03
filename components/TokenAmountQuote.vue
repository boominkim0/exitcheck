<script setup>
import { formatSaleAmount } from '~/utils/display.js'
import { isU64Amount } from '~/utils/jupiter-quote.js'
import { languages, translate } from '~/utils/messages.js'

const props = defineProps({
  mint: { type: String, required: true },
  rawAmount: { type: String, required: true },
  amount: { type: String, required: true },
  symbol: { type: String, required: true },
  language: { type: String, required: true },
})
const t = (key, values) => translate(props.language, key, values)
const state = ref('idle')
const quote = ref(null)
let controller
// Each input mint and exact amount owns its button and pending request.
onBeforeUnmount(() => controller?.abort())

async function check() {
  if (state.value === 'loading') return
  controller = new AbortController()
  const { signal } = controller
  quote.value = null
  state.value = 'loading'
  try {
    const reply = await $fetch('/api/quote/' + props.mint, {
      query: { amount: props.rawAmount }, retry: 0, cache: 'no-store', signal,
    })
    if (signal.aborted) return
    if (!isU64Amount(reply?.outAmount) || typeof reply.receivedAt !== 'string' || !Number.isFinite(Date.parse(reply.receivedAt))) {
      state.value = 'failed'
      return
    }
    quote.value = reply
    state.value = 'ready'
  } catch {
    if (!signal.aborted) state.value = 'failed'
  }
}

const result = computed(() => {
  if (state.value === 'loading') return t('amountQuoteLoading')
  if (state.value === 'failed') return t('amountQuoteFailed')
  if (!quote.value) return ''
  const usdc = formatSaleAmount({ rawAmount: quote.value.outAmount }, 6, props.language)
  const time = new Date(quote.value.receivedAt).toLocaleString(languages[props.language].locale, { timeZoneName: 'shortOffset' })
  return t('amountQuoteResult', { amount: props.amount, symbol: props.symbol, usdc, time })
})
</script>

<template>
  <div class="amount-quote">
    <button class="ghost" type="button" :aria-disabled="state === 'loading'" @click="check">{{ t('amountQuoteButton') }}</button>
    <p role="status" aria-atomic="true">{{ result }}</p>
  </div>
</template>
