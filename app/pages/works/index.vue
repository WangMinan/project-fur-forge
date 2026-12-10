<script setup lang="ts">
import { useAutoAnimate } from '@formkit/auto-animate/vue'
import { publicWorkListResponseSchema } from '~~/shared/schemas/public-content'
const { t } = usePublicI18n()
const [worksGrid] = useAutoAnimate<HTMLUListElement>({
  duration: 240,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
})

/**
 * T20 作品列表：SSR 消费 /api/public/v1/works。
 * 公开端只按名称搜索并分页，作品用途等内部字段不进入查询或 DTO。
 */
usePublicSeo('works')

const route = useRoute()

const requestedPage = computed(() => publicPageFromQuery(route.query.page))
const search = computed(() => publicSearchFromQuery(route.query.q))

const listQuery = computed(() => ({
  page: requestedPage.value,
  q: route.query.q,
}))

const { data: list, error: listError, status, refresh } = await useFetch('/api/public/v1/works', {
  key: 'public-works-list',
  headers: useRequestHeaders(['host']),
  query: listQuery,
  transform: raw => publicWorkListResponseSchema.parse(raw).data,
})

if (listError.value) {
  throw createError({ statusCode: 500, statusMessage: '作品列表暂时无法显示' })
}

const items = computed(() => list.value?.items ?? [])
const filter = computed(() => list.value?.filter ?? { valid: true as const })
const resultCount = computed(() => list.value?.resultCount ?? 0)
const page = computed(() => list.value?.page ?? requestedPage.value)
const pageCount = computed(() => list.value?.pageCount ?? 0)

const clearSearchHref = '/works'

/**
 * 空态区分尚无作品、筛选无匹配与越界页码。
 * 非法筛选对访客与「无匹配」是同一件事，不单独措辞。
 */
type EmptyKind = 'invalid-search' | 'no-works' | 'no-match' | 'out-of-range' | 'search-no-match'
const emptyKind = computed<EmptyKind | null>(() => {
  if (items.value.length > 0) {
    return null
  }
  if (filter.value.valid && resultCount.value > 0 && page.value > pageCount.value) {
    return 'out-of-range'
  }
  if (!search.value.valid) {
    return 'invalid-search'
  }
  if (search.value.active) {
    return 'search-no-match'
  }
  return !filter.value.valid ? 'no-match' : 'no-works'
})

function hrefFor(target: number) {
  return publicPageHref('/works', {
    q: search.value.query || null,
  }, target)
}
usePublicCatalogSeo(list)
</script>

<template>
  <main class="works-page" aria-labelledby="works-page-title">
    <header class="works-page__intro">
      <span class="works-page__background-type" aria-hidden="true">WORKS</span>
      <img
        class="works-page__mark"
        src="/brand/logo-mark.png"
        alt=""
        aria-hidden="true"
        width="1600"
        height="1600"
      >
      <div class="works-page__title-group">
        <h1 id="works-page-title" class="works-page__title">{{ t('ui.works') }}</h1>
      </div>
    </header>

    <section class="works-page__tools" :aria-label="t('ui.searchWorks')">
      <div class="works-page__toolbar">
        <span v-if="search.active && status === 'success'" class="works-page__result-count">
          {{ t('count.results', { count: String(resultCount).padStart(2, '0') }) }}
        </span>
        <PublicCatalogSearch
          action="/works"
          :clear-to="clearSearchHref"
          :query="search.query"
          :show-clear="search.active"
        />
      </div>
    </section>

    <div class="works-page__content">
      <PublicEmptyState v-if="status === 'pending' && items.length === 0" :title="t('ui.catalogLoading')" role="status" aria-busy="true" />
      <PublicEmptyState v-else-if="listError" :title="t('ui.catalogFailed')" role="alert">
        <PublicAction @click="refresh()">{{ t('ui.retry') }}</PublicAction>
      </PublicEmptyState>
      <template v-else-if="items.length > 0">
        <ul ref="worksGrid" class="works-grid" :aria-busy="status === 'pending' || undefined">
          <li
            v-for="work in items"
            :key="work.work.id"
            class="works-grid__item"
          >
            <WorkCard
              :work="work"
              sizes="(min-width: 1024px) 23vw, (min-width: 768px) 31vw, 48vw"
            />
          </li>
        </ul>
        <PublicPagination
          :page="page"
          :page-count="pageCount"
          :href-for="hrefFor"
          :label="t('ui.worksPagination')"
        />
      </template>

      <PublicEmptyState v-else-if="emptyKind === 'out-of-range'" :title="t('ui.emptyWorksPage')">
        <PublicAction :to="hrefFor(1)" variant="secondary">
          {{ t('ui.firstPage') }}
        </PublicAction>
      </PublicEmptyState>

      <PublicEmptyState v-else-if="emptyKind === 'no-works'" :title="t('ui.worksEmpty')" />

      <PublicEmptyState v-else-if="emptyKind === 'invalid-search'" :title="t('ui.invalidSearch')">
        <PublicAction :to="clearSearchHref" variant="secondary">
          {{ t('ui.clearSearch') }}
        </PublicAction>
      </PublicEmptyState>

      <PublicEmptyState v-else-if="emptyKind === 'search-no-match'" :title="t('ui.noMatch')">
        <PublicAction :to="clearSearchHref" variant="secondary">{{ t('ui.clearSearch') }}</PublicAction>
      </PublicEmptyState>

      <!-- 无匹配与参数非法对访客是同一件事：这套条件下没有作品。 -->
      <PublicEmptyState v-else :title="t('ui.noFilteredWorks')">
        <PublicAction to="/works" variant="secondary">
          {{ t('ui.clearFilters') }}
        </PublicAction>
      </PublicEmptyState>
    </div>
  </main>
</template>

<style scoped>
.works-page {
  min-height: 60svh;
}

.works-page__intro,
.works-page__tools,
.works-page__content {
  max-width: var(--public-content-wide);
  margin: 0 auto;
}

.works-page__intro {
  position: relative;
  display: grid;
  align-content: end;
  min-height: clamp(10rem, 14vw, 13rem);
  padding: var(--space-4) var(--public-page-padding);
  overflow: clip;
  isolation: isolate;
}

.works-page__background-type {
  position: absolute;
  inset: clamp(1rem, 2vw, 1.75rem) 0 auto;
  z-index: -1;
  display: grid;
  color: var(--public-background-type);
  font-family: var(--font-role-display-sans);
  font-size: clamp(6rem, 11vw, 10rem);
  font-weight: 700;
  line-height: 0.66;
  letter-spacing: var(--type-display-letter-spacing);
  pointer-events: none;
  user-select: none;
}

.works-page__mark {
  position: absolute;
  inset: clamp(-1.5rem, -1.2vw, -0.75rem) clamp(0.5rem, 3vw, 3rem) auto auto;
  z-index: -1;
  width: clamp(13rem, 18vw, 17rem);
  height: auto;
  object-fit: contain;
  opacity: 0.055;
  filter: grayscale(1);
  transform: translate(8%, -8%) rotate(12deg);
  transform-origin: center;
  pointer-events: none;
  user-select: none;
}

.works-page__title-group {
  width: min(100%, 38rem);
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--public-text-primary);
}

.works-page__title {
  margin-top: var(--space-1);
  font-family: var(--font-role-display);
  font-size: clamp(3.5rem, 5.5vw, 5.5rem);
  font-weight: var(--type-display-weight);
  line-height: 0.9;
  letter-spacing: var(--type-display-letter-spacing);
}

.works-page__tools {
  margin-bottom: var(--space-3);
  padding: var(--space-2) var(--public-page-padding);
}

.works-page__content {
  padding: 0 var(--public-page-padding) var(--space-7);
}

.works-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.works-grid__item {
  min-width: 0;
}

.works-page__toolbar {
  display: grid;
  align-content: end;
  gap: var(--space-2);
  width: min(100%, 39rem);
  margin-left: auto;
}

.works-page__toolbar > :deep(.catalog-search) {
  width: 100%;
}

.works-page__result-count {
  color: var(--public-text-secondary);
  font-family: var(--font-role-metadata);
  font-size: var(--type-metadata-size);
  font-weight: var(--type-metadata-weight);
  line-height: var(--type-metadata-line-height);
}

@media (min-width: 768px) {
  .works-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-5);
  }
}

@media (max-width: 767px) {
  .works-page__intro {
    min-height: 10.5rem;
    padding-top: var(--space-4);
    padding-bottom: var(--space-3);
  }

  .works-page__background-type {
    inset-block-start: 2.25rem;
    font-size: clamp(2.35rem, 9.8vw, 4rem);
    line-height: 0.72;
  }

  .works-page__mark {
    inset: 0.5rem -1rem auto auto;
    width: 7.5rem;
    opacity: 0.045;
    transform: rotate(12deg);
  }

  .works-page__title {
    font-size: clamp(3rem, 14vw, 3.75rem);
  }
}

@media (min-width: 1024px) {
  .works-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-6);
  }
}

</style>
