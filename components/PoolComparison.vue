<script setup>
import { comparePoolSales, marketNumber, SALE_PORTIONS, SWAP_FEE } from '~/utils/exitmath.js'
import { formatMoney, formatPercent, formatSaleAmount } from '~/utils/display.js'
import { messages, translate } from '~/utils/messages.js'

const props = defineProps({
  pools: { type: Array, required: true },
  token: { type: Object, required: true },
  sale: { type: Object, required: true },
  display: { type: Object, required: true },
  language: { type: String, required: true },
  portion: { type: Number, required: true },
  showSizeControl: Boolean,
})
const emit = defineEmits(['select-portion'])
const comparison = computed(() => comparePoolSales(props.token, props.sale, props.pools))
const showSale = computed(() => comparison.value.usesPoolPrices || comparison.value.listedUsd !== null)
// Keep the control available when a small percentage rounds down to zero units.
const canChangeSize = computed(() => props.showSizeControl && !props.token.nonTransferable && props.token.amount > 0 &&
  props.pools.some(pool => marketNumber(pool.tokenPriceUsd) > 0 && marketNumber(pool.reserveUsd) !== null))
const amount = computed(() => formatSaleAmount(props.sale, props.token.decimals, props.language))
const t = (key, values) => translate(props.language, key, values)
const money = (usd, compact = false) => formatMoney(usd, props.display.currency, props.display.rates, compact, props.language)
</script>

<template>
  <div class="pool-comparison">
    <label v-if="canChangeSize" class="cur">
      {{ t('portion') }}
      <select :value="portion" @change="emit('select-portion', Number($event.target.value))">
        <option v-for="size in SALE_PORTIONS" :key="size" :value="size">{{ formatPercent(size, language) }}</option>
      </select>
    </label>
    <table class="pools">
      <caption>{{ showSale ? t('poolSaleTitle', { amount, symbol: token.symbol }) : t('pools') }}</caption>
      <thead><tr>
        <th scope="col">{{ t('pool') }}</th>
        <th scope="col">{{ t('poolMoney') }}</th>
        <th scope="col">{{ t('traded') }}</th>
        <th v-if="showSale" scope="col">{{ t('saleValue') }}</th>
      </tr></thead>
      <tbody>
        <tr v-for="pool in comparison.rows" :key="pool.address">
          <th scope="row">
            {{ pool.name === messages.en.unnamedPool ? t('unnamedPool') : pool.name }}
            <small v-if="pool.dex">{{ pool.dex }}</small>
            <small v-if="pool.usesPoolPrice">{{ t('poolUnitPrice', { price: money(pool.tokenPriceUsd) }) }}</small>
            <small v-else-if="comparison.usesPoolPrices && comparison.listedUsd !== null">{{ t('poolWalletBasis', { amount: money(comparison.listedUsd) }) }}</small>
          </th>
          <td v-if="pool.usableReserveUsd !== undefined">
            {{ money(pool.usableReserveUsd, true) }}
            <small>{{ t('poolReported', { amount: money(pool.reserveUsd, true) }) }}</small>
          </td>
          <td v-else>{{ money(pool.reserveUsd, true) }}</td>
          <td>{{ money(pool.volume24hUsd, true) }}</td>
          <td v-if="showSale">{{ money(pool.receivedUsd) }}</td>
        </tr>
      </tbody>
    </table>
    <p v-if="comparison.oneSided" class="hint one-sided">{{ t('poolOneSided') }}</p>
    <p v-if="showSale" class="hint">{{ t(comparison.usesPoolPrices ? 'poolPriceNote' : 'poolSaleNote', { fee: formatPercent(SWAP_FEE, language) }) }}</p>
  </div>
</template>
