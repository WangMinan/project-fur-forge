<script setup lang="ts">
import type { WorkListItemDto } from '~~/shared/types/contracts'
import { PUBLIC_FEATURED_LIMIT } from '~~/shared/constants/featured'
/**
 * 表格和移动卡片共用选择控件，具体顺序由对应的排序页管理。
 * 展示设置使用独立接口，已发布作品也可直接更新。
 */
const props = defineProps<{
  homeAdoption?: boolean
  limitReached?: boolean
  locked: boolean
  pending: boolean
  /** 表格与卡片两套布局同时存在于 DOM，用作用域前缀保证控件 id 唯一。 */
  scope: string
  work: WorkListItemDto
}>()

const emit = defineEmits<{
  update: [{ featured: boolean } | { showInHomeAdoptions: boolean }]
}>()
const checked = computed(() => props.homeAdoption ? props.work.purpose === 'adoption' && props.work.showInHomeAdoptions : props.work.featured)
const position = computed(() => props.homeAdoption ? props.work.homeAdoptionOrder : props.work.sortOrder)
const tab = computed(() => props.homeAdoption ? 'home-adoptions' : 'featured')
const inputId = computed(() => `${props.scope}-${tab.value}-${props.work.id}`)
const unavailableReason = computed(() => {
  if (checked.value) {
    return null
  }
  if (props.homeAdoption) {
    return props.work.purpose === 'adoption' && props.work.hasAdoptionArtwork ? null : '需设定图或横版封面'
  }
  if (!props.work.portraitStudioPhotoAssetId) {
    return '需竖版出厂照'
  }
  return props.limitReached ? `代表作品已达到 ${PUBLIC_FEATURED_LIMIT} 件上限` : null
})

function commitSelection(event: Event) {
  const value = (event.target as HTMLInputElement).checked
  emit('update', props.homeAdoption ? { showInHomeAdoptions: value } : { featured: value })
}
</script>

<template>
  <div class="ordering">
    <div class="ordering__row">
      <input
        :id="inputId"
        class="ordering__checkbox"
        type="checkbox"
        :checked="checked"
        :disabled="locked || unavailableReason !== null"
        @change="commitSelection"
      >
      <label class="ordering__label" :for="inputId">{{ homeAdoption ? '首页设定领养' : '设为代表作品' }}</label>
    </div>
    <span v-if="checked && homeAdoption && work.purpose === 'adoption' && !work.hasAdoptionArtwork" class="ordering__requirement">待补领养图</span>
    <span v-if="unavailableReason" class="ordering__requirement">{{ unavailableReason }}</span>
    <NuxtLink v-if="checked && position !== null" :to="`/admin/works?tab=${tab}`" class="ordering__link">
      第 {{ position + 1 }} 位 · 调序
    </NuxtLink>
    <p v-if="pending" class="ordering__status" role="status">保存中…</p>
  </div>
</template>

<style scoped>
.ordering {
  display: grid;
  gap: var(--admin-space-1);
  min-width: 0;
}

.ordering__row {
  display: flex;
  align-items: center;
  gap: var(--admin-space-2);
}

.ordering__label {
  font-size: var(--admin-font-xs);
  color: var(--admin-text-secondary);
}

.ordering__checkbox:focus-visible {
  border-color: var(--admin-border-focus);
  outline: none;
  box-shadow: 0 0 0 3px var(--admin-focus-ring);
}

.ordering__checkbox:disabled {
  opacity: 0.55;
  cursor: default;
}

.ordering__checkbox {
  margin: 0;
  flex-shrink: 0;
  width: 1.1rem;
  height: 1.1rem;
  accent-color: var(--admin-accent-primary);
}

.ordering__status,
.ordering__position,
.ordering__requirement,
.ordering__link {
  margin: 0;
  font-size: var(--admin-font-xs);
  color: var(--admin-text-tertiary);
}

.ordering__requirement {
  color: var(--admin-status-warning);
}

.ordering__link {
  color: var(--admin-accent-primary);
  font-weight: 600;
}
@media (max-width: 1023px) {
  .ordering__label, .ordering__link {
    display: inline-flex;
    align-items: center;
    min-height: var(--admin-touch-target);
  }
}
</style>
