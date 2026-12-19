<template>
  <div class="wv-sheet-mask" data-testid="sheet-mask" @click.self="emit('close')">
    <section class="wv-sheet" role="dialog" aria-modal="true" :data-testid="testid">
      <header v-if="title" class="wv-sheet-title">{{ title }}</header>
      <div class="wv-sheet-body"><slot /></div>
      <button type="button" class="wv-sheet-cancel" data-testid="sheet-cancel" @click="emit('close')">取消</button>
    </section>
  </div>
</template>

<script setup>
defineProps({
  title: { type: String, default: '' },
  testid: { type: String, default: 'sheet' },
})
const emit = defineEmits(['close'])
</script>
