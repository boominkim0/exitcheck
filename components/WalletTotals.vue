<script setup>
defineProps({ figures: { type: Array, required: true } })
</script>

<template>
  <dl class="headline" aria-live="polite" aria-atomic="true">
    <div v-for="fig in figures" :key="fig.kind" class="fig" :class="fig.kind">
      <dt class="k">{{ fig.label }}</dt>
      <dd class="v">
        <template v-for="(group, index) in fig.amount" :key="index">
          <wbr v-if="index" />
          <span class="amount-group">
            <template v-for="(word, i) in group.match(/\S+\s*|\s+/gu)" :key="i"><wbr v-if="i" />{{ word }}</template>
          </span>
        </template>
      </dd>
    </div>
  </dl>
</template>
