<script setup lang="ts">
import PublicCatalogSearchForm from './PublicCatalogSearchForm.vue'

const { t } = usePublicI18n()
const props = defineProps<{
  action: string
  clearTo: string
  hiddenFields?: Readonly<Record<string, string | null | undefined>>
  query: string
  showClear: boolean
}>()
const router = useRouter()
const route = useRoute()
const navOpen = useState('public-mobile-nav-open', () => false)
const languageOpen = useState('public-language-menu-open', () => false)
const disclosure = useTemplateRef<HTMLDetailsElement>('disclosure')
const trigger = useTemplateRef<HTMLElement>('trigger')
const mobilePanel = useTemplateRef<HTMLElement>('mobilePanel')
const inlineForm = useTemplateRef<InstanceType<typeof PublicCatalogSearchForm>>('inlineForm')
const animateInline = shallowRef(false)
const usePopover = shallowRef(false)
const mobileOpen = shallowRef(false)
const instantClose = shallowRef(false)
const draft = shallowRef(props.query)
const mobilePanelId = useId()
let compact: MediaQueryList | undefined

watch(() => props.query, value => { draft.value = value })
watch([navOpen, languageOpen], ([isNavOpen, isLanguageOpen]) => {
  if (isNavOpen || isLanguageOpen) closeMobileSearch(false, true)
})
watch(() => route.fullPath, () => {
  closeMobileSearch(false, true)
})

function onHeaderPointerDown(event: PointerEvent) {
  if (!mobileOpen.value || !(event.target instanceof Element)) return
  if (event.target.closest('[data-testid="public-header"]')) {
    closeMobileSearch(false, true)
  }
}

function syncCompactSearch() {
  usePopover.value = Boolean(compact?.matches && typeof mobilePanel.value?.showPopover === 'function')
  if (!usePopover.value) closeMobileSearch(false, true)
  else if (disclosure.value) disclosure.value.open = false
}

onMounted(() => {
  compact = matchMedia('(max-width: 767px)')
  compact.addEventListener('change', syncCompactSearch)
  document.addEventListener('pointerdown', onHeaderPointerDown, true)
  syncCompactSearch()
})

onBeforeUnmount(() => {
  compact?.removeEventListener('change', syncCompactSearch)
  document.removeEventListener('pointerdown', onHeaderPointerDown, true)
})

function toggleSearch(event: MouseEvent) {
  const details = disclosure.value
  if (!details) return
  event.preventDefault()
  if (usePopover.value) {
    if (mobileOpen.value) closeMobileSearch()
    else openMobileSearch()
    return
  }
  animateInline.value = true
  details.open = !details.open
  if (!details.open) {
    trigger.value?.focus({ preventScroll: true })
    return
  }
  trigger.value?.focus({ preventScroll: true })
  requestAnimationFrame(async () => {
    if (!details.open || inlineForm.value?.focus()) return
    await Promise.allSettled(details.getAnimations({ subtree: true }).map(animation => animation.finished))
    if (details.open && document.activeElement === trigger.value) inlineForm.value?.focus()
  })
}

function openMobileSearch() {
  const button = trigger.value
  const panel = mobilePanel.value
  if (!button || !panel) return
  instantClose.value = false
  panel.classList.remove('catalog-search__mobile--instant-close')
  const headerBottom = document.querySelector<HTMLElement>('[data-testid="public-header"]')?.getBoundingClientRect().bottom ?? 0
  const buttonRect = button.getBoundingClientRect()
  if (buttonRect.top < headerBottom || window.innerHeight - buttonRect.bottom < 130) {
    button.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  const anchorBottom = Math.max(button.getBoundingClientRect().bottom, headerBottom)
  panel.style.setProperty('--search-anchor-bottom', `${anchorBottom}px`)
  panel.showPopover()
  mobileOpen.value = true
}

function closeMobileSearch(restoreFocus = true, instant = false) {
  if (!mobileOpen.value) return
  instantClose.value = instant
  mobileOpen.value = false
  const panel = mobilePanel.value
  if (panel?.matches(':popover-open')) {
    if (instant) {
      panel.classList.add('catalog-search__mobile--instant-close')
      void panel.offsetWidth
    }
    panel.hidePopover()
  }
  if (restoreFocus) trigger.value?.focus({ preventScroll: true })
}

function closeSearchOnEscape(event: KeyboardEvent) {
  if (event.isComposing) return
  if (mobileOpen.value) {
    event.preventDefault()
    closeMobileSearch()
    return
  }
  if (!disclosure.value?.open) return
  event.preventDefault()
  animateInline.value = true
  disclosure.value.open = false
  trigger.value?.focus({ preventScroll: true })
}

function buildSearchUrl(form: HTMLFormElement) {
  const params = new URLSearchParams()
  for (const [name, value] of new FormData(form)) {
    if (typeof value === 'string') params.append(name, value)
  }
  return `${props.action}?${params}`
}

function submitInline(event: SubmitEvent) {
  event.preventDefault()
  void router.push(buildSearchUrl(event.target as HTMLFormElement))
}

function submitMobile(event: SubmitEvent) {
  event.preventDefault()
  void router.push(buildSearchUrl(event.target as HTMLFormElement))
  closeMobileSearch()
}
</script>

<template>
  <div class="catalog-search" :class="{ 'catalog-search--mobile-open': mobileOpen }">
    <details
      ref="disclosure"
      class="catalog-search__disclosure"
      :open="showClear && !usePopover"
      :data-animate="animateInline ? '' : undefined"
      @keydown.esc="closeSearchOnEscape"
    >
      <summary
        ref="trigger"
        class="catalog-search__trigger"
        :aria-expanded="usePopover ? mobileOpen : undefined"
        :aria-controls="usePopover ? mobilePanelId : undefined"
        @click="toggleSearch"
      >
        <span class="catalog-search__open-label">
          <PublicSearchIcon />
          {{ t('ui.search') }}
        </span>
        <span class="catalog-search__close-label">{{ t('ui.cancelSearch') }}</span>
      </summary>
      <PublicCatalogSearchForm
        ref="inlineForm"
        v-model="draft"
        class="catalog-search__form"
        :action="action"
        :clear-to="clearTo"
        :hidden-fields="hiddenFields"
        :show-clear="showClear"
        @submit="submitInline"
      />
    </details>
    <div
      :id="mobilePanelId"
      ref="mobilePanel"
      class="catalog-search__mobile"
      :class="{ 'catalog-search__mobile--instant-close': instantClose }"
      popover="manual"
      @click.self="closeMobileSearch()"
      @keydown.esc="closeSearchOnEscape"
    >
      <PublicCatalogSearchForm
        v-model="draft"
        class="catalog-search__mobile-form"
        autofocus
        :action="action"
        :clear-to="clearTo"
        :hidden-fields="hiddenFields"
        :show-clear="showClear"
        @submit="submitMobile"
        @clear="closeMobileSearch()"
      />
    </div>
  </div>
</template>

<style scoped>
.catalog-search {
  --search-trigger-width: 5.5rem;
  width: min(100%, 34rem);
}

.catalog-search__disclosure {
  position: relative;
  min-height: 2.75rem;
}

.catalog-search__trigger {
  position: absolute;
  inset: 0 0 auto auto;
  display: grid;
  place-items: center;
  width: var(--search-trigger-width);
  min-height: 2.75rem;
  padding: 0 var(--space-2);
  background: var(--public-bg-primary);
  color: var(--public-text-primary);
  border: 1px solid var(--public-border-primary);
  border-radius: var(--radius-ui);
  cursor: pointer;
  font-family: var(--font-role-ui);
  font-size: var(--type-ui-size);
  font-weight: var(--type-ui-weight);
  list-style: none;
}

.catalog-search__trigger::-webkit-details-marker {
  display: none;
}

.catalog-search__trigger:focus-visible {
  outline: 3px solid var(--public-focus-ring);
  outline-offset: 2px;
}

.catalog-search__open-label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}

.catalog-search__close-label,
.catalog-search__disclosure[open] .catalog-search__open-label,
.catalog-search--mobile-open .catalog-search__open-label {
  display: none;
}

.catalog-search__disclosure[open] .catalog-search__close-label,
.catalog-search--mobile-open .catalog-search__close-label {
  display: inline;
}

@media (hover: hover) {
  .catalog-search__trigger:hover {
    background: var(--ui-bg-hover);
  }
}

.catalog-search__form {
  margin-inline-end: calc(var(--search-trigger-width) + var(--space-2));
  margin-inline-start: auto;
  width: calc(100% - var(--search-trigger-width) - var(--space-2));
}

@supports selector(details::details-content) {
  @media (prefers-reduced-motion: no-preference) {
    .catalog-search__disclosure {
      --search-duration: 230ms;
    }

    .catalog-search__disclosure::details-content {
      transition: content-visibility var(--search-duration) allow-discrete;
    }

    .catalog-search__form :deep(.catalog-search-fields) {
      width: 0;
      transition: width var(--search-duration) cubic-bezier(0.2, 0.78, 0.32, 1);
    }

    .catalog-search__disclosure[open] .catalog-search__form :deep(.catalog-search-fields) {
      width: 100%;
    }

    @starting-style {
      .catalog-search__disclosure[data-animate][open] .catalog-search__form :deep(.catalog-search-fields) {
        width: 0;
      }
    }
  }
}

.catalog-search__mobile {
  position: fixed;
  inset: var(--search-anchor-bottom) 0 0;
  width: 100%;
  height: auto;
  margin: 0;
  padding: var(--space-3) var(--public-page-padding);
  overflow: auto;
  overscroll-behavior: contain;
  border: 0;
  color: var(--public-text-primary);
  background: transparent;
  display: none;
  isolation: isolate;
}

.catalog-search__mobile:popover-open {
  display: block;
}

.catalog-search__mobile::before {
  position: absolute;
  z-index: -1;
  inset: 0;
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--public-bg-primary) 35%, transparent),
    color-mix(in srgb, var(--public-bg-primary) 68%, transparent) 8rem
  );
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  pointer-events: none;
  content: '';
}

.catalog-search__mobile-form {
  width: min(100%, 34rem);
  margin: 0 auto;
  transform-origin: center top;
}

:global(html:has(.catalog-search__mobile:popover-open)) {
  overflow: hidden;
}

@media (prefers-reduced-motion: no-preference) {
  .catalog-search__mobile {
    --search-exit-duration: 150ms;
    transition:
      display var(--search-exit-duration) allow-discrete,
      overlay var(--search-exit-duration) allow-discrete;
  }

  .catalog-search__mobile::before {
    opacity: 0;
    transition: opacity var(--search-exit-duration) var(--motion-ease-standard);
  }

  .catalog-search__mobile:popover-open::before {
    opacity: 1;
    transition-duration: 140ms;
  }

  .catalog-search__mobile-form {
    opacity: 0;
    scale: 1;
    transition: opacity var(--search-exit-duration) var(--motion-ease-standard);
  }

  .catalog-search__mobile:popover-open .catalog-search__mobile-form {
    opacity: 1;
    transition: scale 210ms var(--motion-ease-spring);
  }

  @starting-style {
    .catalog-search__mobile:popover-open::before {
      opacity: 0;
    }

    .catalog-search__mobile:popover-open .catalog-search__mobile-form {
      scale: 1 0.68;
    }
  }
}

.catalog-search__mobile--instant-close,
.catalog-search__mobile--instant-close::before,
.catalog-search__mobile--instant-close .catalog-search__mobile-form {
  transition: none !important;
}

@media (prefers-reduced-transparency: reduce) {
  .catalog-search__mobile::before,
  .catalog-search__mobile:popover-open::before {
    background: var(--public-bg-tertiary);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
</style>
