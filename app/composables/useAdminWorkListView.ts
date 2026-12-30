import type { SuitFilter } from '~/utils/suit-options'
import type { Ref } from 'vue'
import type {
  PublicationStatus,
  WorkListItemDto,
  WorkPurpose,
} from '~~/shared/types/contracts'
import {
  adminWorkPageCount,
  filterAdminWorks,
  paginateAdminWorks,
} from '~/utils/admin-work-list'

export function useAdminWorkListView(works: Ref<WorkListItemDto[]>) {
  const query = shallowRef('')
  const suitType = shallowRef<SuitFilter>('all')
  const purpose = shallowRef<WorkPurpose | 'all'>('all')
  const publicationStatus = shallowRef<PublicationStatus | 'all'>('all')
  const page = shallowRef(1)
  const pageSize = shallowRef(10)

  const filteredWorks = computed(() => filterAdminWorks(works.value, {
    publicationStatus: publicationStatus.value,
    purpose: purpose.value,
    suitType: suitType.value,
    query: query.value,
  }))
  const pageCount = computed(() => adminWorkPageCount(filteredWorks.value.length, pageSize.value))
  const visibleWorks = computed(() => paginateAdminWorks(
    filteredWorks.value,
    page.value,
    pageSize.value,
  ))
  const visibleFrom = computed(() => filteredWorks.value.length === 0
    ? 0
    : (page.value - 1) * pageSize.value + 1)
  const visibleTo = computed(() => Math.min(
    page.value * pageSize.value,
    filteredWorks.value.length,
  ))
  const filtersActive = computed(() => (
    query.value.trim().length > 0
    || suitType.value !== 'all'
    || purpose.value !== 'all'
    || publicationStatus.value !== 'all'
  ))

  watch([query, suitType, purpose, publicationStatus, pageSize], () => {
    page.value = 1
  })
  watch(pageCount, (count) => {
    if (page.value > count) {
      page.value = count
    }
  })

  function resetFilters() {
    query.value = ''
    suitType.value = 'all'
    purpose.value = 'all'
    publicationStatus.value = 'all'
  }

  return {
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
  }
}
