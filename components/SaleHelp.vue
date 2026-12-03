<script setup>
import { translate } from '~/utils/messages.js'

const props = defineProps({ language: { type: String, required: true } })
const t = key => translate(props.language, key)
</script>

<template>
  <details class="sale-help">
    <summary>{{ t('helpTitle') }}</summary>
    <div class="help-panels">
      <figure>
        <svg viewBox="0 0 156 72" aria-hidden="true" focusable="false">
          <rect x="8" y="24" width="24" height="24" rx="5" class="help-token" />
          <path d="M42 36h23m-7-7 7 7-7 7" class="help-arrow" />
          <circle v-for="x in [84, 110, 136]" :key="x" :cx="x" cy="36" r="10" class="help-coin" />
        </svg>
        <figcaption><b>{{ t('helpLast') }}</b>{{ t('helpLastBody') }}</figcaption>
      </figure>
      <figure>
        <svg viewBox="0 0 156 72" aria-hidden="true" focusable="false">
          <g v-for="(count, i) in [3, 2, 1]" :key="count" :transform="'translate(0,' + i * 24 + ')'">
            <rect x="12" y="3" width="18" height="18" rx="4" class="help-token" />
            <path d="M42 12h23m-6-6 6 6-6 6" class="help-arrow" />
            <circle v-for="j in count" :key="j" :cx="82 + (j - 1) * 24" cy="12" r="8" class="help-coin" />
          </g>
        </svg>
        <figcaption><b>{{ t('helpNext') }}</b>{{ t('helpNextBody') }}</figcaption>
      </figure>
    </div>
  </details>
</template>
