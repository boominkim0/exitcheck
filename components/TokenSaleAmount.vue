<script setup>
import { canCheckTokenAmount, estimateTokenAmount } from '~/utils/exitmath.js'
import { decimalSeparator, formatMoney, formatSaleAmount } from '~/utils/display.js'
import { translate } from '~/utils/messages.js'
import { canRequestUsdcQuote } from '~/utils/jupiter-quote.js'
import TokenAmountQuote from '~/components/TokenAmountQuote.vue'

const props = defineProps({
  token: { type: Object, required: true },
  display: { type: Object, required: true },
  language: { type: String, required: true },
  live: Boolean,
})
const input = ref('')
const decimal = computed(() => decimalSeparator(props.language))
watch(decimal, (next, previous) => {
  // Keep a typed quantity when switching languages. Never reinterpret a grouped number.
  input.value = input.value.includes(next) ? '' : input.value.replace(previous, next)
})
const result = computed(() => estimateTokenAmount(props.token, input.value, decimal.value))
const sale = computed(() => result.value.sale)
const fieldId = computed(() => 'sale-amount-' + props.token.mint)
const t = (key, values) => translate(props.language, key, values)
const quantity = rawAmount => formatSaleAmount({ rawAmount }, props.token.decimals, props.language)
const money = usd => formatMoney(usd, props.display.currency, props.display.rates, false, props.language)
</script>

<template>
  <details v-if="canCheckTokenAmount(token)" class="exact-sale">
    <summary>{{ t('exactTitle') }}</summary>
    <label :for="fieldId">{{ t('exactLabel', { symbol: token.symbol }) }}</label>
    <p :id="fieldId + '-hint'" class="hint">{{ t('exactHint', { amount: quantity(token.rawAmount), symbol: token.symbol, decimal }) }}</p>
    <div class="ask">
      <input :id="fieldId" v-model="input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false"
        :aria-invalid="!!result.error" :aria-describedby="fieldId + '-hint ' + fieldId + '-result'" />
    </div>
    <div :id="fieldId + '-result'" role="status" aria-atomic="true">
      <p v-if="result.error">{{ t(result.error, { unit: quantity('1'), symbol: token.symbol }) }}</p>
      <template v-else-if="sale">
        <p v-if="sale.via !== 'none' || sale.excludedListedUsd != null">{{ t('listed') }} · {{ money(sale.excludedListedUsd ?? sale.value) }}</p>
        <p v-if="result.reason">{{ t('noEstimate') }} · {{ t(result.reason) }}</p>
        <template v-else>
          <p><strong>{{ t('solanaOnly') }} · {{ money(sale.received) }}</strong></p>
          <p class="hint">{{ t(sale.quotedUsd == null ? 'methodPool' : 'methodJupiter') }}</p>
          <p v-if="sale.quotedUsd > sale.value" class="hint">{{ t('exactCap', { quote: money(sale.quotedUsd) }) }}</p>
        </template>
      </template>
    </div>
    <TokenAmountQuote v-if="live && canRequestUsdcQuote(token.mint, sale?.rawAmount)"
      :key="token.mint + '/' + sale.rawAmount" :mint="token.mint" :raw-amount="sale.rawAmount"
      :amount="quantity(sale.rawAmount)" :symbol="token.symbol" :language="language" />
  </details>
</template>
