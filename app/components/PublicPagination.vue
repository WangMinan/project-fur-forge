<script setup lang="ts">
const { t } = usePublicI18n()
/**
 * 公开端底部编号分页。
 *
 * 全部使用普通链接：SSR 直出、无 JavaScript 时可用、键盘可达。
 * 不使用自动无限滚动，也不以「加载更多」为默认交互。
 */
const props = defineProps<{
  page: number
  pageCount: number
  /** 生成某一页的地址；由页面决定查询参数形态。 */
  hrefFor: (page: number) => string
  label?: string
}>()

/** 首末页常驻，当前页左右各一页，其余用省略号，避免页码过多。 */
const WINDOW = 1
const numbersTrack = useTemplateRef<HTMLOListElement>('numbersTrack')
const underline = useTemplateRef<HTMLElement>('underline')
const hoveredPage = shallowRef<number>()
const focusedPage = shallowRef<number>()
const { position, lineStyle } = useSlidingUnderline(
  numbersTrack,
  underline,
  () => `[data-page-number="${hoveredPage.value ?? focusedPage.value ?? props.page}"]`,
)

function previewPage(page: number, event: PointerEvent) {
  if (event.pointerType !== 'touch' && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    hoveredPage.value = page
  }
}

function focusPage(page: number, event: FocusEvent) {
  if ((event.target as HTMLElement).matches(':focus-visible')) focusedPage.value = page
}

const pages = computed(() => {
  const numbers = new Set<number>([1, props.pageCount])
  for (
    let page = props.page - WINDOW;
    page <= props.page + WINDOW;
    page += 1
  ) {
    if (page >= 1 && page <= props.pageCount) {
      numbers.add(page)
    }
  }
  const sorted = [...numbers].sort((left, right) => left - right)
  const entries: Array<{
    compactHidden: boolean
    key: string
    page: number | null
  }> = []
  sorted.forEach((page, index) => {
    const previous = sorted[index - 1]
    if (previous !== undefined && page - previous > 1) {
      entries.push({ compactHidden: true, key: `gap-${page}`, page: null })
    }
    entries.push({
      compactHidden: (
        (page === 1 || page === props.pageCount)
        && Math.abs(page - props.page) > WINDOW
      ),
      key: `page-${page}`,
      page,
    })
  })
  return entries
})
</script>

<template>
  <nav
    v-if="pageCount > 0"
    class="pagination"
    :aria-label="label ?? t('ui.pagination')"
  >
    <a
      v-if="page > 1"
      class="pagination__step"
      :href="hrefFor(page - 1)"
      rel="prev"
    >
      <span class="pagination__arrow" aria-hidden="true">‹</span>
      <span class="pagination__step-label">{{ t('ui.previousPage') }}</span>
    </a>
    <span
      v-else
      class="pagination__step pagination__step--disabled"
      aria-disabled="true"
    >
      <span class="pagination__arrow" aria-hidden="true">‹</span>
      <span class="pagination__step-label">{{ t('ui.previousPage') }}</span>
    </span>

    <ol
      ref="numbersTrack"
      class="pagination__list"
      :data-indicator-ready="position ? '' : undefined"
      @pointerleave="hoveredPage = undefined"
    >
      <li
        v-for="entry in pages"
        :key="entry.key"
        class="pagination__entry"
        :class="{ 'pagination__entry--compact-hidden': entry.compactHidden }"
      >
        <span v-if="entry.page === null" class="pagination__gap">…</span>
        <a
          v-else-if="entry.page !== page"
          class="pagination__page"
          :data-page-number="entry.page"
          :href="hrefFor(entry.page)"
          :aria-label="t('count.page', { page: entry.page })"
          @pointerenter="previewPage(entry.page, $event)"
          @pointerdown="hoveredPage = entry.page"
          @focus="focusPage(entry.page, $event)"
          @blur="focusedPage = undefined"
        >{{ entry.page }}</a>
        <span
          v-else
          class="pagination__page pagination__page--current"
          :data-page-number="entry.page"
          aria-current="page"
          :aria-label="t('count.currentPage', { page: entry.page })"
          @pointerenter="previewPage(entry.page, $event)"
        >{{ entry.page }}</span>
      </li>
      <li
        ref="underline"
        class="pagination__underline public-sliding-underline"
        aria-hidden="true"
        :data-direction="position?.direction"
        :style="lineStyle"
      />
    </ol>

    <a
      v-if="page < pageCount"
      class="pagination__step"
      :href="hrefFor(page + 1)"
      rel="next"
    >
      <span class="pagination__step-label">{{ t('ui.nextPage') }}</span>
      <span class="pagination__arrow" aria-hidden="true">›</span>
    </a>
    <span
      v-else
      class="pagination__step pagination__step--disabled"
      aria-disabled="true"
    >
      <span class="pagination__step-label">{{ t('ui.nextPage') }}</span>
      <span class="pagination__arrow" aria-hidden="true">›</span>
    </span>
  </nav>
</template>

<style scoped>
.pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  margin-top: var(--space-8);
}

.pagination__list {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.pagination__underline {
  display: none;
  color: var(--public-accent-primary);
}

.pagination__list[data-indicator-ready] .pagination__underline {
  display: block;
}

.pagination__page,
.pagination__step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 3rem;
  border: 0;
  background: transparent;
  color: var(--public-text-secondary);
  font-family: var(--font-role-ui);
  font-size: var(--type-ui-size);
  font-weight: var(--type-ui-weight);
  line-height: var(--type-ui-line-height);
  letter-spacing: var(--type-ui-letter-spacing);
  font-variant-numeric: tabular-nums;
  transition:
    color var(--motion-duration-feedback) var(--motion-ease-standard),
    background-color var(--motion-duration-feedback) var(--motion-ease-standard),
    border-color var(--motion-duration-feedback) var(--motion-ease-standard);
}

.pagination__page {
  width: 3rem;
  padding: 0;
  border-bottom: 2px solid transparent;
}

.pagination__step {
  gap: var(--space-2);
  min-width: 6.75rem;
  padding: 0 var(--space-4);
  border-bottom: 1px solid var(--public-border-primary);
}

.pagination__page:hover,
.pagination__step:hover {
  border-bottom-color: var(--public-accent-primary);
  color: var(--public-text-primary);
}

.pagination__page:active,
.pagination__step:active {
  color: var(--public-accent-active);
}

.pagination__page:focus-visible,
.pagination__step:focus-visible {
  outline: 3px solid var(--public-focus-ring);
  outline-offset: 2px;
}

.pagination__page--current {
  border-bottom-color: var(--public-accent-primary);
  color: var(--public-text-primary);
  font-weight: var(--type-ui-weight);
}

.pagination__page--current:hover {
  color: var(--public-text-primary);
}

.pagination__list[data-indicator-ready] .pagination__page {
  border-bottom-color: transparent;
}

.pagination__step--disabled {
  border-bottom-color: var(--public-border-secondary);
  color: var(--public-text-tertiary);
  opacity: 0.58;
}

.pagination__step--disabled:hover {
  border-bottom-color: var(--public-border-secondary);
  color: var(--public-text-tertiary);
}

.pagination__gap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.5rem;
  color: var(--public-text-tertiary);
}

.pagination__arrow {
  font-size: var(--font-size-lg);
  line-height: 1;
}

@media (max-width: 479px) {
  .pagination {
    gap: var(--space-2);
  }

  .pagination__list {
    gap: var(--space-1);
  }

  .pagination__entry--compact-hidden {
    display: none;
  }

  .pagination__page,
  .pagination__step {
    width: 2.75rem;
    min-width: 2.75rem;
    min-height: 2.75rem;
    padding: 0;
  }

  .pagination__step-label {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
}
</style>
