<script setup>
import { compareWalletChecks } from '~/utils/exitmath.js'
import { formatMoney, formatPercent } from '~/utils/display.js'
import { languages, translate } from '~/utils/messages.js'

const props = defineProps({
  previous: { type: Object, required: true },
  latest: { type: Object, required: true },
  portion: { type: Number, required: true },
  display: { type: Object, required: true },
  language: { type: String, required: true },
})
const comparison = computed(() => compareWalletChecks(props.previous.tokens, props.latest.tokens, props.portion))
const t = (key, values) => translate(props.language, key, values)
const money = value => formatMoney(value, props.display.currency, props.display.rates, false, props.language)
const time = stamp => new Date(stamp).toLocaleString(languages[props.language].locale, { timeZoneName: 'shortOffset' })
const change = computed(() => {
  const delta = comparison.value.changeUsd
  if (delta === null) return t('unavailable')
  const amount = money(Math.abs(delta))
  if (amount === t('unavailable') || delta === 0) return amount
  return (delta > 0 ? '+' : '−') + amount
})
</script>

<template>
  <section class="check-comparison" aria-labelledby="comparison-title">
    <h2 id="comparison-title">{{ t('comparisonTitle', { share: formatPercent(portion, language) }) }}</h2>
    <template v-if="comparison.matched">
      <p>{{ t('comparisonMatched', { count: comparison.matched }) }}</p>
      <dl>
        <div>
          <dt>{{ t('previousCheck') }} <time :datetime="previous.fetchedAt">{{ time(previous.fetchedAt) }}</time></dt>
          <dd>{{ money(comparison.previousUsd) }}</dd>
        </div>
        <div>
          <dt>{{ t('latestCheck') }} <time :datetime="latest.fetchedAt">{{ time(latest.fetchedAt) }}</time></dt>
          <dd>{{ money(comparison.latestUsd) }}</dd>
        </div>
        <div><dt>{{ t('estimateChange') }}</dt><dd>{{ change }}</dd></div>
      </dl>
    </template>
    <p v-else>{{ t('comparisonEmpty') }}</p>
    <p v-if="comparison.previousOnly || comparison.latestOnly" class="hint">{{ t('comparisonOneSide', comparison) }}</p>
    <p v-if="comparison.matched && (previous.balancesPartial || latest.balancesPartial)" class="hint">{{ t('comparisonPartialBalances') }}</p>
  </section>
</template>
