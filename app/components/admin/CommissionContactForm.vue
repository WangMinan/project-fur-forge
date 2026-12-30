<script setup lang="ts">
import { commissionContactSchema, commissionSubmissionDetailResponseSchema } from '~~/shared/schemas/commission'
import type { CommissionSubmissionDetailDto } from '~~/shared/types/contracts'
import { AdminApiError } from '~/composables/useAdminApi'
import { manualSuitOptions, suitOptions } from '~/utils/suit-options'

const props = defineProps<{ detail: CommissionSubmissionDetailDto }>()
const emit = defineEmits<{ cancel: [], saved: [value: CommissionSubmissionDetailDto] }>()
const api = useAdminApi()
const { status: authStatus } = useAdminAuth()
const leaveConfirmation = useTemplateRef<{ request: () => Promise<boolean> }>('leaveConfirmation')
const initial = props.detail
const draft = reactive({
  nickname: initial.nickname, species: initial.species ?? '', suitType: initial.suitType ?? '' as const,
  phone: initial.phone?.number ?? '', qq: initial.qq ?? '',
  heightCm: String(initial.heightCm ?? ''), weightKg: String(initial.weightKg ?? ''),
})
const fields = [
  { key: 'nickname', label: '称呼', hint: '请填写称呼，最多 50 个字。', max: 50 },
  { key: 'species', label: '物种', hint: '请填写有效物种，最多 50 个字。', max: 50 },
  { key: 'phone', label: '中国大陆手机号（选填）', hint: '请填写有效的 11 位手机号。', max: 11 },
  { key: 'qq', label: 'QQ', hint: '请填写 5–12 位有效 QQ 号。', max: 12 },
  { key: 'heightCm', label: '身高（cm）', hint: '请输入 80–250 之间的整数。', max: 3 },
  { key: 'weightKg', label: '体重（kg）', hint: '请输入 20–300 之间的数，最多一位小数。', max: 5 },
] as const
const baseline = JSON.stringify(draft)
const dirty = computed(() => JSON.stringify(draft) !== baseline)
const saving = shallowRef(false)
const error = shallowRef('')
const errors = ref<Record<string, string>>({})
const form = useTemplateRef<HTMLFormElement>('form')
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) { event.preventDefault(); event.returnValue = '' }
}
onBeforeRouteLeave(async () => {
  if (!dirty.value || authStatus.value === 'guest') return true
  return !saving.value && Boolean(await leaveConfirmation.value?.request())
})
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  form.value?.querySelector('input')?.focus({ preventScroll: true })
})
onUnmounted(() => window.removeEventListener('beforeunload', beforeUnload))

async function save() {
  if (saving.value || !dirty.value) return
  errors.value = {}
  error.value = ''
  const parsed = commissionContactSchema.safeParse({
    nickname: draft.nickname, species: draft.species.trim() || (initial.species ? '' : null),
    suitType: draft.suitType || null, qq: draft.qq.trim(),
    phone: draft.phone.trim() ? { countryCode: '+86', number: draft.phone.trim() } : null,
    heightCm: Number(draft.heightCm), weightKg: Number(draft.weightKg),
  })
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = fields.find(item => item.key === issue.path[0])
      if (field) errors.value[field.key] = field.hint
    }
  }
  else {
    saving.value = true
    try {
      const response = await api(`/api/admin/v1/commissions/${initial.id}`, {
        method: 'PUT', body: { expectedVersion: initial.version, contact: parsed.data },
        schema: commissionSubmissionDetailResponseSchema,
      })
      emit('saved', response.data)
      return
    }
    catch (cause) {
      if (cause instanceof AdminApiError && cause.reason === 'COMMISSION_QQ_PENDING') {
        errors.value.qq = '该 QQ 已有待处理申请，请核对后再保存。'
      }
      else {
        error.value = cause instanceof AdminApiError && cause.reason === 'VERSION_CONFLICT'
          ? '申请已被其他人修改。请保留需要的内容，刷新页面后重试。'
          : '保存失败，已保留填写内容，请稍后重试。'
      }
    }
    finally { saving.value = false }
  }
  await nextTick()
  form.value?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus()
}
</script>

<template>
  <form ref="form" class="editor-card__grid" novalidate @submit.prevent="save">
    <template v-for="field in fields" :key="field.key">
      <div class="field">
        <label class="field__label" :for="`edit-${field.key}`">{{ field.label }}</label>
        <input
          :id="`edit-${field.key}`" v-model="draft[field.key]" class="field__input" :disabled="saving"
          :maxlength="field.max" :required="field.key !== 'phone' && (field.key !== 'species' || Boolean(initial.species))"
          :inputmode="field.key === 'weightKg' ? 'decimal' : field.max === 50 ? 'text' : 'numeric'"
          :aria-invalid="Boolean(errors[field.key])" :aria-describedby="errors[field.key] ? `error-${field.key}` : undefined"
          @input="errors[field.key] = ''"
        >
        <p v-if="errors[field.key]" :id="`error-${field.key}`" class="field__error">{{ errors[field.key] }}</p>
      </div>
      <div v-if="field.key === 'species'" class="field field--wide">
        <label class="field__label" for="edit-suit">兽装类型</label>
        <AdminSelect id="edit-suit" v-model="draft.suitType" :disabled="saving" :options="initial.suitType ? suitOptions : manualSuitOptions" />
      </div>
    </template>
    <p v-if="error" class="field__error field--wide" role="alert" tabindex="-1">{{ error }}</p>
    <div class="contact-actions field--wide">
      <AdminAction :disabled="saving" @click="emit('cancel')">取消</AdminAction>
      <AdminAction type="submit" variant="primary" :loading="saving" :disabled="!dirty">保存资料</AdminAction>
    </div>
  </form>
  <AdminDiscardChangesDialog ref="leaveConfirmation" />
</template>

<style scoped src="~/assets/css/admin-editor-fields.css" />
<style scoped>
.contact-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--admin-space-2); }
</style>
