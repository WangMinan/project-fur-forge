<script setup lang="ts">
const { t } = usePublicI18n()
const props = defineProps<{
  action: string
  clearTo: string
  hiddenFields?: Readonly<Record<string, string | null | undefined>> | undefined
  showClear: boolean
  autofocus?: boolean
}>()
const emit = defineEmits<{
  submit: [SubmitEvent]
  clear: []
}>()
const query = defineModel<string>({ required: true })
const input = useTemplateRef<HTMLInputElement>('input')

function clearSearch() {
  if (props.showClear) {
    emit('clear')
    return
  }
  query.value = ''
  input.value?.focus({ preventScroll: true })
}

defineExpose({
  focus() {
    input.value?.focus({ preventScroll: true })
    return document.activeElement === input.value
  },
})
</script>

<template>
  <form method="get" :action="action" role="search" @submit="emit('submit', $event)">
    <div class="catalog-search-fields">
      <input
        ref="input"
        v-model="query"
        class="catalog-search-fields__input"
        type="search"
        name="q"
        :autofocus="autofocus || undefined"
        :aria-label="t('ui.searchByName')"
        maxlength="100"
        autocomplete="off"
        :placeholder="t('ui.enterName')"
      >
      <template v-for="(value, name) in hiddenFields" :key="name">
        <input v-if="value" type="hidden" :name="name" :value="value">
      </template>
      <PublicAction
        v-if="query || showClear"
        class="catalog-search-fields__clear"
        variant="text"
        :to="showClear ? clearTo : undefined"
        :aria-label="t('ui.clearSearch')"
        @click="clearSearch"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m7 7 10 10M17 7 7 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
      </PublicAction>
      <PublicAction type="submit" class="catalog-search-fields__submit" :aria-label="t('ui.search')">
        <PublicSearchIcon />
      </PublicAction>
    </div>
  </form>
</template>

<style scoped>
.catalog-search-fields {
  --search-submit-size: 2.75rem;
  position: relative;
  width: 100%;
  height: 2.75rem;
  margin-inline-start: auto;
  overflow: clip;
  background: var(--public-bg-primary);
  border: 1px solid var(--public-border-primary);
  border-radius: var(--radius-ui);
}

.catalog-search-fields__input {
  display: block;
  width: 100%;
  min-width: 0;
  height: 100%;
  min-height: 0;
  padding: var(--space-2) var(--space-3);
  padding-inline-end: calc(var(--search-submit-size) + var(--space-2));
  color: var(--public-text-primary);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: var(--type-body-size);
  line-height: var(--type-ui-line-height);
}

.catalog-search-fields:has(.catalog-search-fields__input:focus-visible) {
  border-color: var(--public-border-focus);
}

.catalog-search-fields:has(.catalog-search-fields__clear) .catalog-search-fields__input {
  padding-inline-end: calc(2 * var(--search-submit-size) + var(--space-2));
}

.catalog-search-fields:has(.catalog-search-fields__clear) .catalog-search-fields__input::-webkit-search-cancel-button {
  display: none;
}

.catalog-search-fields__input:focus-visible {
  outline: 2px solid var(--public-focus-ring);
  outline-offset: -2px;
}

.catalog-search-fields > .catalog-search-fields__submit {
  position: absolute;
  inset: 0 0 0 auto;
  display: grid;
  place-items: center;
  width: var(--search-submit-size);
  height: 100%;
  min-height: 0;
  padding: 0;
  border-radius: 0 calc(var(--radius-ui) - 1px) calc(var(--radius-ui) - 1px) 0;
}

.catalog-search-fields__submit :deep(svg) {
  display: block;
  width: 1rem;
  height: 1rem;
}

.catalog-search-fields .catalog-search-fields__submit:active:not(:disabled):not([aria-disabled='true']) {
  background: var(--public-accent-active);
  border-color: var(--public-accent-active);
  transform: none;
}

.catalog-search-fields__clear {
  position: absolute;
  inset: 0 var(--search-submit-size) 0 auto;
  width: var(--search-submit-size);
  height: 100%;
  min-height: 0;
  color: var(--public-text-secondary);
}

.catalog-search-fields__clear:focus-visible {
  outline-offset: -4px;
}

.catalog-search-fields__submit:focus-visible {
  outline: 2px solid var(--public-text-inverse);
  outline-offset: -4px;
}
</style>
