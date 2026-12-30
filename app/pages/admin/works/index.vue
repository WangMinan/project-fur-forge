<script setup lang="ts">
import { suitLabel } from '~~/shared/schemas/suit-type'
import {
  deleteWorkResponseSchema,
  managedWorkResponseSchema,
  workListResponseSchema,
} from '~~/shared/schemas/work'
import type {
  WorkListItemDto,
  WorkPublicationCheckDto,
} from '~~/shared/types/contracts'
import { workPublicationCheckResponseSchema } from '~~/shared/schemas/publication'
import { AdminApiError } from '~/composables/useAdminApi'
import {
  ADOPTION_STATUS_LABELS,
  PUBLICATION_STATUS_LABELS,
  WORK_PURPOSE_LABELS,
} from '~/utils/work-labels'
import { formatCnyMinorUnits } from '~/utils/format'
import { workApiErrorText } from '~/utils/work-errors'
import { PUBLIC_FEATURED_LIMIT } from '~/utils/work-form'
import { PUBLICATION_BLOCKER_LABELS } from '~/utils/media-labels'
import { ADMIN_MEDIA_CARD_PREVIEW_WIDTH } from '~~/shared/constants/admin-media-preview'
import { adminMediaPreviewUrl } from '~/utils/admin-media-preview'

definePageMeta({
  layout: 'admin',
  ssr: false,
})

useSeoMeta({
  title: '作品管理',
  robots: 'noindex, nofollow',
})

const adminApi = useAdminApi()
const route = useRoute()
const activeTab = computed(() => route.query.tab === 'home-adoptions' ? 'home-adoptions' : route.query.tab === 'featured' ? 'featured' : 'all')
const status = ref<'error' | 'loading' | 'ready'>('loading')
const works = ref<WorkListItemDto[]>([])
const featuredOrder = useFeaturedWorkOrder()
const homeOrder = useFeaturedWorkOrder('home-adoptions')
const order = computed(() => activeTab.value === 'home-adoptions' ? homeOrder : featuredOrder)
const {
  filteredWorks,
  filtersActive,
  page,
  pageCount,
  pageSize,
  publicationStatus,
  purpose,
  suitType,
  query,
  resetFilters,
  visibleFrom,
  visibleTo,
  visibleWorks,
} = useAdminWorkListView(works)
const publicationChecks = ref<Record<string, WorkPublicationCheckDto | null>>({})
const deleteTarget = ref<WorkListItemDto | null>(null)
const deleting = ref(false)
const actionError = ref<{ message: string, title: string } | null>(null)

const orderingPendingId = ref<string | null>(null)
const featuredRemovingId = ref<string | null>(null)

const PUBLICATION_TONES = {
  draft: 'warning',
  published: 'success',
  unpublished: 'neutral',
} as const

/** 公开首页只消费已发布的精选，超出上限时给出可核对的提示。 */
const publishedFeaturedCount = computed(() => works.value.filter(
  work => work.featured && work.publicationStatus === 'published',
).length)
const featuredCount = computed(() => works.value.filter(work => work.featured).length)

/**
 * 列表缩略图用哪张资产。
 *
 * 领养作品优先使用出厂主图，缺失时使用领养横版封面或设定图。
 */
function thumbAssetId(work: WorkListItemDto) {
  return work.primaryAssetId
    ?? (work.purpose === 'adoption' ? work.adoptionCoverAssetId ?? work.designSheetAssetId : null)
}

function adoptionSummary(work: WorkListItemDto) {
  if (work.purpose !== 'adoption') {
    return null
  }
  const status = work.adoptionStatus
    ? ADOPTION_STATUS_LABELS[work.adoptionStatus]
    : '待人工确认状态'
  const price = work.priceCnyMinor === null
    ? '不公开价格'
    : formatCnyMinorUnits(work.priceCnyMinor)
  return `${status} · ${price}`
}

function blockerSummary(work: WorkListItemDto) {
  if (work.publicationStatus === 'published') {
    return '当前已发布'
  }
  const check = publicationChecks.value[work.id]
  if (!check) {
    return '发布检查暂不可用'
  }
  if (check.canPublish) {
    return '无发布阻断'
  }
  const labels = check.blockers.slice(0, 2).map(
    blocker => PUBLICATION_BLOCKER_LABELS[blocker],
  )
  return `${labels.join('；')}${check.blockers.length > 2 ? `；另 ${check.blockers.length - 2} 项` : ''}`
}

async function loadWorks() {
  status.value = 'loading'
  try {
    const result = await adminApi('/api/admin/v1/works', {
      schema: workListResponseSchema,
    })
    works.value = result.data
    const checks = await Promise.all(result.data.map(async (work) => {
      try {
        const response = await adminApi(
          `/api/admin/v1/works/${work.id}/publication-check`,
          { schema: workPublicationCheckResponseSchema },
        )
        return [work.id, response.data] as const
      }
      catch {
        return [work.id, null] as const
      }
    }))
    publicationChecks.value = Object.fromEntries(checks)
    status.value = 'ready'
  }
  catch {
    status.value = 'error'
  }
}

/** 已发布作品也走展示设置接口；完整作品字段仍保留下架门禁。 */
async function updateOrdering(
  work: WorkListItemDto,
  patch: { featured: boolean } | { showInHomeAdoptions: boolean },
) {
  if (orderingPendingId.value !== null) {
    return
  }
  actionError.value = null
  orderingPendingId.value = work.id
  try {
    await adminApi(`/api/admin/v1/works/${work.id}/presentation`, {
      method: 'PUT',
      body: {
        expectedVersion: work.version,
        payload: patch,
      },
      schema: managedWorkResponseSchema,
    })
    await loadWorks()
  }
  catch (error) {
    if (error instanceof AdminApiError && error.status === 401) {
      return
    }
    actionError.value = {
      title: '展示设置未保存',
      message: workApiErrorText(error, '保存失败，请刷新后重试。'),
    }
    // 原生 checkbox 在 change 后会先改变 DOM 状态；失败时重新读取服务端真值，
    // 避免“提示未保存但界面仍显示已勾选”的误导。
    await loadWorks()
  }
  finally {
    orderingPendingId.value = null
  }
}

async function removeFromOrder(work: WorkListItemDto) {
  const selectedOrder = order.value
  const home = activeTab.value === 'home-adoptions'
  if (featuredRemovingId.value !== null || selectedOrder.pendingId.value !== null) {
    return
  }
  actionError.value = null
  featuredRemovingId.value = work.id
  try {
    await adminApi(`/api/admin/v1/works/${work.id}/presentation`, {
      method: 'PUT',
      body: {
        expectedVersion: work.version,
        payload: home ? { showInHomeAdoptions: false } : { featured: false },
      },
      schema: managedWorkResponseSchema,
    })
    await selectedOrder.load()
  }
  catch (error) {
    if (error instanceof AdminApiError && error.status === 401) {
      return
    }
    actionError.value = {
      title: '作品未移出',
      message: workApiErrorText(error, '保存失败，已保留原顺序，请重新加载后重试。'),
    }
    await selectedOrder.load()
  }
  finally {
    featuredRemovingId.value = null
  }
}

async function deleteWork() {
  const target = deleteTarget.value
  if (!target || deleting.value) {
    return
  }
  actionError.value = null
  deleting.value = true
  try {
    await adminApi(`/api/admin/v1/works/${target.id}`, {
      method: 'DELETE',
      body: { expectedVersion: target.version, payload: {} },
      schema: deleteWorkResponseSchema,
    })
    works.value = works.value.filter(work => work.id !== target.id)
    deleteTarget.value = null
  }
  catch (error) {
    if (error instanceof AdminApiError && error.status === 401) {
      return
    }
    deleteTarget.value = null
    actionError.value = {
      title: '作品未删除',
      message: workApiErrorText(error, '未能确认删除结果，请刷新作品列表查看。'),
    }
  }
  finally {
    deleting.value = false
  }
}

watch(activeTab, (tab) => {
  actionError.value = null
  if (tab !== 'all') {
    void order.value.load()
  }
  else {
    void loadWorks()
  }
}, { immediate: true })
</script>

<template>
  <AdminShell current="works">
    <div class="admin-list-page works-page">
      <AdminPageHeader
        title="作品管理"
        :meta="activeTab === 'all' && status === 'ready' ? `共 ${works.length} 件作品`
          : activeTab !== 'all' && order.status.value === 'ready' ? `共 ${order.items.value.length} 件` : undefined"
      >
        <AdminAction to="/admin/works/new" variant="primary">创建作品</AdminAction>
      </AdminPageHeader>

      <nav class="works-tabs" aria-label="作品管理视图">
        <NuxtLink
          to="/admin/works"
          class="works-tabs__item"
          :aria-current="activeTab === 'all' ? 'page' : undefined"
        >全部作品</NuxtLink>
        <NuxtLink
          to="/admin/works?tab=featured"
          class="works-tabs__item"
          :aria-current="activeTab === 'featured' ? 'page' : undefined"
        >代表作品</NuxtLink>
        <NuxtLink
          to="/admin/works?tab=home-adoptions"
          class="works-tabs__item"
          :aria-current="activeTab === 'home-adoptions' ? 'page' : undefined"
        >首页设定领养</NuxtLink>
      </nav>
      <div v-if="actionError" class="admin-feedback" role="alert">
        <strong>{{ actionError.title }}</strong>
        <p>{{ actionError.message }}</p>
      </div>

      <div v-if="activeTab === 'all' && status === 'loading'" class="works-page__notice" role="status">
        正在加载作品列表…
      </div>

      <div v-else-if="activeTab === 'all' && status === 'error'" class="works-page__notice works-page__notice--error">
        <p role="alert">作品列表加载失败，请检查网络连接后重试。</p>
        <AdminAction @click="loadWorks">重试</AdminAction>
      </div>

      <p
        v-if="activeTab === 'all' && status === 'ready' && publishedFeaturedCount > PUBLIC_FEATURED_LIMIT"
        class="works-page__featured-warning"
        role="status"
      >
        已发布代表作品 {{ publishedFeaturedCount }} 件，首页只显示排序最前的
        {{ PUBLIC_FEATURED_LIMIT }} 件。
      </p>

      <AdminWorkListToolbar
        v-if="activeTab === 'all' && status === 'ready' && works.length > 0"
        v-model:query="query"
        v-model:suit-type="suitType"
        v-model:purpose="purpose"
        v-model:publication-status="publicationStatus"
        :filters-active="filtersActive"
        :result-count="filteredWorks.length"
        :total-count="works.length"
        @reset="resetFilters"
      />

      <div v-if="activeTab === 'all' && status === 'ready' && works.length === 0" class="works-page__empty">
        <p class="works-page__empty-title">暂无作品</p>
        <p class="works-page__empty-text">先创建作品草稿，再到编辑页添加图片并查看发布条件。</p>
        <AdminAction to="/admin/works/new" variant="primary">
          创建第一件作品
        </AdminAction>
      </div>

      <div
        v-else-if="activeTab === 'all' && status === 'ready' && filteredWorks.length === 0"
        class="works-page__empty"
      >
        <p class="works-page__empty-title">没有符合条件的作品</p>
        <p class="works-page__empty-text">换一个关键词或筛选条件后再试。</p>
        <AdminAction @click="resetFilters">清除查找与筛选</AdminAction>
      </div>

      <template v-else-if="activeTab === 'all' && status === 'ready'">
        <AdminListTable
          label="作品管理表格"
          :columns="['作品 / 物种', '用途', '代表作品', '首页设定领养', '发布状态', '媒体', '操作']"
        >
          <tr v-for="work in visibleWorks" :key="work.id">
            <td>
              <div class="works-table__work">
                <span class="works-table__thumb">
                  <!-- 低分辨率缩略图：表格格子只有 3rem，不需要原图。 -->
                  <img
                    v-if="thumbAssetId(work)"
                    :src="adminMediaPreviewUrl(thumbAssetId(work)!, ADMIN_MEDIA_CARD_PREVIEW_WIDTH)"
                    alt=""
                    loading="lazy"
                    referrerpolicy="same-origin"
                  >
                  <span v-else aria-hidden="true">无图</span>
                </span>
                <span class="works-table__name">
                  <NuxtLink :to="`/admin/works/${work.id}`" class="works-table__link">
                    {{ work.characterName }}
                  </NuxtLink>
                  <small class="works-table__species">{{ work.species }} · {{ suitLabel(work.suitType, '不展示') }}</small>
                </span>
              </div>
            </td>
            <td>
              <span class="works-table__purpose">{{ WORK_PURPOSE_LABELS[work.purpose] }}</span>
              <span v-if="adoptionSummary(work)" class="works-table__adoption">
                {{ adoptionSummary(work) }}
              </span>
            </td>
            <td>
              <AdminWorkOrderingControls
                scope="table"
                :work="work"
                :limit-reached="featuredCount >= PUBLIC_FEATURED_LIMIT"
                :pending="orderingPendingId === work.id" :locked="orderingPendingId !== null"
                @update="updateOrdering(work, $event)"
              />
            </td>
            <td>
              <AdminWorkOrderingControls
                v-if="work.purpose === 'adoption'"
                home-adoption scope="table" :work="work" :pending="orderingPendingId === work.id" :locked="orderingPendingId !== null"
                @update="updateOrdering(work, $event)"
              />
              <span v-else aria-label="不适用">—</span>
            </td>
            <td>
              <AdminStatusBadge
                :tone="PUBLICATION_TONES[work.publicationStatus]"
                :label="PUBLICATION_STATUS_LABELS[work.publicationStatus]"
              />
              <span v-if="work.publicationStatus !== 'published'" class="works-table__blockers">{{ blockerSummary(work) }}</span>
            </td>
            <td>
              <span class="works-table__media-links">
                <NuxtLink
                  v-if="work.purpose === 'adoption'"
                  :to="`/admin/works/${work.id}#adoption-cover`"
                >封面 {{ work.adoptionCoverAssetId ? '有' : '无' }}</NuxtLink>
                <NuxtLink
                  v-if="work.purpose === 'adoption'"
                  :to="`/admin/works/${work.id}#design-sheet`"
                >设定图 {{ work.designSheetAssetId ? '有' : '无' }}</NuxtLink>
                <NuxtLink :to="`/admin/works/${work.id}#studio-photos`">出厂照 {{ work.studioPhotoCount }}/5</NuxtLink>
              </span>
            </td>
            <td>
              <div class="works-table__actions">
                <AdminAction :to="`/admin/works/${work.id}`" class="works-table__edit" variant="text">编辑</AdminAction>
                <AdminAction
                  class="works-table__delete"
                  variant="text"
                  :aria-label="`删除 ${work.characterName}`"
                  @click="deleteTarget = work"
                >删除</AdminAction>
              </div>
            </td>
          </tr>
          <template #mobile>
            <ul class="works-cards" role="list">
              <li v-for="work in visibleWorks" :key="work.id" class="works-card">
                <span class="works-card__thumb">
                  <img
                    v-if="thumbAssetId(work)"
                    :src="adminMediaPreviewUrl(thumbAssetId(work)!, ADMIN_MEDIA_CARD_PREVIEW_WIDTH)"
                    alt=""
                    loading="lazy"
                    referrerpolicy="same-origin"
                  >
                  <span v-else aria-hidden="true">无图</span>
                </span>
                <div class="works-card__body">
                  <p class="works-card__name">
                    {{ work.characterName }}
                  </p>
                  <p class="works-card__row works-card__row--muted">物种：{{ work.species }} · {{ suitLabel(work.suitType, '不展示') }}</p>
                  <p class="works-card__row">
                    {{ WORK_PURPOSE_LABELS[work.purpose] }}
                    <AdminStatusBadge
                      :tone="PUBLICATION_TONES[work.publicationStatus]"
                      :label="PUBLICATION_STATUS_LABELS[work.publicationStatus]"
                    />
                  </p>
                  <p v-if="adoptionSummary(work)" class="works-card__row works-card__row--muted">
                    {{ adoptionSummary(work) }}
                  </p>
                  <AdminWorkOrderingControls
                    scope="card"
                    :work="work"
                    :limit-reached="featuredCount >= PUBLIC_FEATURED_LIMIT"
                    :pending="orderingPendingId === work.id" :locked="orderingPendingId !== null"
                    @update="updateOrdering(work, $event)"
                  />
                  <AdminWorkOrderingControls
                    v-if="work.purpose === 'adoption'"
                    home-adoption scope="card" :work="work" :pending="orderingPendingId === work.id" :locked="orderingPendingId !== null"
                    @update="updateOrdering(work, $event)"
                  />
                  <p class="works-card__row works-card__row--muted">
                    横版封面 {{ work.purpose === 'adoption' && work.adoptionCoverAssetId ? '有' : work.purpose === 'adoption' ? '无' : '—' }}
                    · 设定图 {{ work.purpose === 'adoption' && work.designSheetAssetId ? '有' : work.purpose === 'adoption' ? '无' : '—' }}
                    · 出厂照 {{ work.studioPhotoCount }}/5
                  </p>
                  <p class="works-card__row works-card__row--muted">{{ blockerSummary(work) }}</p>
                  <p class="works-card__row works-card__quick-links">
                    <NuxtLink
                      v-if="work.purpose === 'adoption'"
                      :to="`/admin/works/${work.id}#adoption-cover`"
                    >编辑横版封面</NuxtLink>
                    <NuxtLink
                      v-if="work.purpose === 'adoption'"
                      :to="`/admin/works/${work.id}#design-sheet`"
                    >编辑设定图</NuxtLink>
                    <NuxtLink :to="`/admin/works/${work.id}#studio-photos`">编辑出厂照</NuxtLink>
                  </p>
                </div>
                <div class="works-card__actions">
                  <AdminAction :to="`/admin/works/${work.id}`" class="works-card__edit" variant="text">编辑</AdminAction>
                  <AdminAction
                    class="works-card__delete"
                    variant="text"
                    :aria-label="`删除 ${work.characterName}`"
                    @click="deleteTarget = work"
                  >删除</AdminAction>
                </div>
              </li>
            </ul>
          </template>
        </AdminListTable>

        <AdminPagination
          v-model:page="page"
          v-model:page-size="pageSize"
          :page-count="pageCount"
          :result-count="filteredWorks.length"
          :visible-from="visibleFrom"
          :visible-to="visibleTo"
        />
      </template>

      <AdminFeaturedWorkOrderPanel
        v-if="activeTab !== 'all'"
        :home-adoption="activeTab === 'home-adoptions'"
        :error="order.error.value"
        :items="order.items.value"
        :pending-id="order.pendingId.value"
        :removing-id="featuredRemovingId"
        :status="order.status.value"
        @move="order.move"
        @reload="order.load"
        @remove="removeFromOrder"
      />

      <AdminConfirmDialog
        :open="deleteTarget !== null"
        :title="deleteTarget ? `删除「${deleteTarget.characterName}」？` : '删除作品？'"
        confirm-label="确认删除"
        confirm-loading-label="删除中…"
        :busy="deleting"
        tone="danger"
        @confirm="deleteWork"
        @cancel="deleteTarget = null"
      >
        <p>作品资料与公开图片会被删除，私有原图保留。此操作无法撤销。</p>
      </AdminConfirmDialog>

    </div>
  </AdminShell>
</template>

<style scoped>
/* 页头、主操作与表格样式来自 admin-base.css 的 .admin-list-* 共用类。 */

.works-tabs {
  flex-wrap: wrap;
  display: flex;
  gap: var(--admin-space-1);
  width: fit-content;
  max-width: 100%;
  margin: 0 0 var(--admin-space-4);
  padding: var(--admin-space-1);
  border-radius: var(--admin-radius-md);
  background: var(--admin-bg-subtle);
}

.works-tabs__item {
  min-height: var(--admin-control-height);
  display: inline-flex;
  align-items: center;
  padding: 0 var(--admin-space-4);
  border: 1px solid transparent;
  border-radius: var(--admin-radius-sm);
  color: var(--admin-text-secondary);
  font-size: var(--admin-font-sm);
  font-weight: 600;
  text-decoration: none;
}

.works-tabs__item[aria-current='page'] {
  border-color: var(--admin-border-secondary);
  background: var(--admin-bg-primary);
  color: var(--admin-accent-primary);
}

.works-tabs__item:focus-visible {
  outline: none;
  box-shadow: 0 0 0 var(--admin-focus-width) var(--admin-focus-ring);
}

.works-page__notice {
  background: var(--admin-bg-primary);
  border: 1px solid var(--admin-border-secondary);
  border-radius: var(--admin-radius-lg);
  padding: var(--admin-space-6);
  text-align: center;
  color: var(--admin-text-secondary);
  font-size: var(--admin-font-sm);
}

.works-page__notice--error {
  display: grid;
  gap: var(--admin-space-3);
  justify-items: center;
  color: var(--admin-status-error);
}

.works-page__notice--error p {
  margin: 0;
}

.works-page__featured-warning {
  margin: 0 0 var(--admin-space-4);
  padding: var(--admin-space-3) var(--admin-space-4);
  border-radius: var(--admin-radius-md);
  color: var(--admin-status-warning);
  background: var(--admin-status-warning-soft);
  font-size: var(--admin-font-sm);
  line-height: var(--admin-line-normal);
}

.works-table__purpose {
  display: block;
}

.works-table__adoption {
  display: block;
  margin-top: 0.1rem;
  font-size: var(--admin-font-xs);
  color: var(--admin-text-tertiary);
}


.works-page__empty {
  background: var(--admin-bg-primary);
  border: 1px dashed var(--admin-border-primary);
  border-radius: var(--admin-radius-lg);
  padding: var(--admin-space-8);
  text-align: center;
  display: grid;
  gap: var(--admin-space-2);
  justify-items: center;
}

.works-page__empty-title {
  margin: 0;
  font-size: var(--admin-font-md);
  font-weight: 600;
}

.works-page__empty-text {
  margin: 0 0 var(--admin-space-3);
  font-size: var(--admin-font-sm);
  color: var(--admin-text-secondary);
}

.works-table__work {
  display: flex;
  align-items: center;
  gap: var(--admin-space-3);
}

.works-table__thumb {
  flex: none;
  width: 3rem;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: var(--admin-radius-sm);
  background: var(--admin-bg-subtle);
  color: var(--admin-text-tertiary);
  font-size: 0.625rem;
}

.works-table__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.works-table__name {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}

.works-table__link {
  font-weight: 600;
  color: var(--admin-text-primary);
}

.works-table__link:hover {
  color: var(--admin-accent-primary);
}

.works-table__species {
  max-width: 10rem;
  overflow-wrap: anywhere;
  color: var(--admin-text-secondary);
}

.works-table__media-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--admin-space-2);
  margin-top: var(--admin-space-1);
  font-size: var(--admin-font-xs);
}

.works-table__media-links a { white-space: nowrap; }

.works-table__blockers {
  display: block;
  max-width: 18rem;
  color: var(--admin-text-secondary);
  font-size: var(--admin-font-xs);
  line-height: var(--admin-line-normal);
}

.works-table__edit,
.works-card__edit,
.works-table__delete,
.works-card__delete {
  min-height: var(--admin-touch-target);
  white-space: nowrap;
}

.works-table__actions,
.works-card__actions {
  display: flex;
  align-items: center;
  gap: var(--admin-space-3);
}

.works-table__delete,
.works-card__delete {
  color: var(--admin-danger);
}

.works-cards {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: var(--admin-space-3);
}

.works-card {
  display: flex;
  gap: var(--admin-space-3);
  align-items: flex-start;
  background: var(--admin-bg-primary);
  border: 1px solid var(--admin-border-secondary);
  border-radius: var(--admin-radius-md);
  padding: var(--admin-space-3);
}

.works-card__body {
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  flex-direction: column;
  gap: var(--admin-space-2);
}

.works-card__thumb {
  flex: none;
  width: 4rem;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: var(--admin-radius-sm);
  background: var(--admin-bg-subtle);
  color: var(--admin-text-tertiary);
  font-size: 0.625rem;
}

.works-card__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.works-card__name {
  margin: 0;
  font-weight: 600;
}

.works-card__row {
  margin: 0;
  display: flex;
  align-items: center;
  gap: var(--admin-space-2);
  flex-wrap: wrap;
  font-size: var(--admin-font-sm);
}

.works-card__row--muted {
  font-size: var(--admin-font-xs);
  color: var(--admin-text-secondary);
}

.works-card__quick-links a {
  color: var(--admin-accent-primary);
}

.works-card__actions {
  margin-left: auto;
  flex-direction: column;
  align-items: flex-end;
  gap: 0;
}

</style>
