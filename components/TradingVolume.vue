<script setup>
import { compareTradingVolume } from '~/utils/exitmath.js'
import { formatMoney, formatPercent } from '~/utils/display.js'
import { translate } from '~/utils/messages.js'

const props = defineProps({
  token: { type: Object, required: true },
  sale: { type: Object, required: true },
  display: { type: Object, required: true },
  language: { type: String, required: true },
})
const comparison = computed(() => compareTradingVolume(props.token, props.sale))
const hasVolume = computed(() => comparison.value.markets.some(market => market.volumeUsd !== null))
const t = (key, values) => translate(props.language, key, values)
const money = usd => formatMoney(usd, props.display.currency, props.display.rates, false, props.language)
</script>

<template>
  <div v-if="hasVolume" class="trading-volume">
    <table class="pools">
      <caption>
        <strong>{{ t('volumeTitle') }}</strong>
        <span v-if="comparison.listedUsd !== null">{{ t('volumeBasis', { amount: money(comparison.listedUsd) }) }}</span>
      </caption>
      <thead><tr>
        <th scope="col">{{ t('volumeMarket') }}</th>
        <th scope="col">{{ t('traded') }}</th>
        <th v-if="comparison.listedUsd !== null" scope="col">{{ t('saleVolumeShare') }}</th>
      </tr></thead>
      <tbody>
        <tr v-for="market in comparison.markets" :key="market.label">
          <th scope="row">{{ t(market.label) }}</th>
          <td>{{ money(market.volumeUsd) }}</td>
          <td v-if="comparison.listedUsd !== null">{{ formatPercent(market.share, language) }}</td>
        </tr>
      </tbody>
    </table>
    <p class="hint">{{ t('volumeNote') }}</p>
  </div>
  <p v-else class="hint">{{ t('volumeMissing') }}</p>
</template>
