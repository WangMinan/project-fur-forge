<script setup lang="ts">
const { t } = usePublicI18n()
// T26–T27 邮件行动组：打开邮件客户端（mailto）+ 复制邮箱。
// 邮箱只来自公开投影；复制反馈用 aria-live 宣告，键盘按原生按钮操作。
// 复制成功图标切换动效参考 UI Moments Originals Copy Button（Copyright (c) 2026 guanmo-ai，MIT License），
// 仅复用图标缩放与勾选描边思路，保持按钮文案、位置及现有状态浮层不变。
const props = withDefaults(defineProps<{
  email: string
  showAddress?: boolean
  subject?: string | undefined
}>(), {
  showAddress: false,
  subject: undefined,
})

const route = useRoute()

const mailtoHref = computed(() => {
  const base = `mailto:${props.email}`
  return props.subject ? `${base}?subject=${encodeURIComponent(props.subject)}` : base
})

const copyState = ref<'copied' | 'failed' | 'idle'>('idle')
let copyTimer: ReturnType<typeof setTimeout> | null = null

/** 部分内嵌浏览器（如微信）不支持异步剪贴板 API，退回隐藏 textarea 复制。 */
function copyWithExecCommand(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.inset = '0 auto auto 0'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  area.setSelectionRange(0, area.value.length)
  let ok = false
  try {
    ok = document.execCommand('copy')
  }
  catch {
    ok = false
  }
  area.remove()
  return ok
}

async function onCopy() {
  trackPublicContactAction(route.path, 'email_copy')
  if (copyTimer) {
    clearTimeout(copyTimer)
    copyTimer = null
  }
  let copied = false
  try {
    await navigator.clipboard.writeText(props.email)
    copied = true
  }
  catch {
    copied = copyWithExecCommand(props.email)
  }
  copyState.value = copied ? 'copied' : 'failed'
  copyTimer = setTimeout(() => {
    copyState.value = 'idle'
    copyTimer = null
  }, 3_000)
}

function onEmailOpen() {
  trackPublicContactAction(route.path, 'email_open')
}

onScopeDispose(() => {
  if (copyTimer) {
    clearTimeout(copyTimer)
  }
})
</script>

<template>
  <div class="email-actions">
    <div v-if="showAddress" class="email-actions__identity">
      <h3 class="email-actions__label">{{ t('ui.email') }}</h3>
      <p class="email-actions__address">{{ email }}</p>
    </div>
    <div class="email-actions__buttons">
      <PublicAction :href="mailtoHref" variant="secondary" @click="onEmailOpen">
        <span class="email-actions__open-label">
          <span class="email-actions__mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <path d="m3 6 9 7 9-7" />
            </svg>
          </span>
          {{ t('ui.openEmail') }}
        </span>
      </PublicAction>
      <span class="email-actions__copy-anchor">
        <PublicAction
          class="email-actions__copy"
          variant="secondary"
          :data-copy-state="copyState"
          @click="onCopy"
        >
          <span class="email-actions__open-label">
            <span
              class="email-actions__mark"
              :class="{ 'email-actions__mark--copied': copyState === 'copied' }"
              aria-hidden="true"
            >
              <svg
                class="email-actions__copy-icon"
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <g class="email-actions__copy-clip">
                  <rect x="8" y="8" width="12" height="12" rx="2" />
                  <path d="M16 8V4H4v12h4" />
                </g>
                <path
                  class="email-actions__copy-check"
                  d="M5.5 12.5 10 17 18.5 7.5"
                  pathLength="1"
                />
              </svg>
            </span>
            {{ t('ui.copyEmail') }}
          </span>
        </PublicAction>
        <span
          v-if="copyState !== 'idle'"
          class="email-actions__feedback"
          :class="`email-actions__feedback--${copyState}`"
          :role="copyState === 'failed' ? 'alert' : 'status'"
        >
          {{ t(copyState === 'copied' ? 'ui.copiedFeedback' : 'ui.copyFailed') }}
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.email-actions {
  display: grid;
  gap: var(--space-4);
  justify-items: start;
}

.email-actions__identity {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.email-actions__label {
  font-size: var(--font-size-sm);
  font-weight: 700;
  line-height: var(--line-height-heading);
}

.email-actions__address {
  max-width: 100%;
  color: var(--public-text-secondary);
  font-family: var(--font-role-metadata);
  font-size: var(--type-ui-size);
  line-height: var(--type-ui-line-height);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.email-actions__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.email-actions__copy {
  min-width: 7.5rem;
}

.email-actions__open-label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.email-actions__mark {
  display: grid;
  flex: 0 0 1.5rem;
  width: 1.5rem;
  height: 1.5rem;
  place-items: center;
  border-radius: 50%;
  color: var(--public-text-inverse);
  background: var(--public-accent-primary);
  transition: background-color var(--motion-duration-state) var(--motion-ease-standard);
}

.email-actions__mark--copied {
  background: var(--public-status-open);
}

.email-actions__copy-clip {
  transform-box: view-box;
  transform-origin: center;
  transition:
    transform 300ms var(--motion-ease-playful) 70ms,
    opacity var(--motion-duration-state) var(--motion-ease-standard) 70ms;
}

.email-actions__copy-check {
  stroke-width: 2.4;
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  opacity: 0;
  transition:
    stroke-dashoffset var(--motion-duration-feedback) var(--motion-ease-standard),
    opacity var(--motion-duration-feedback) var(--motion-ease-standard);
}

.email-actions__mark--copied .email-actions__copy-clip {
  transform: scale(0.4);
  opacity: 0;
  transition:
    transform 280ms var(--motion-ease-playful),
    opacity var(--motion-duration-state) var(--motion-ease-standard);
}

.email-actions__mark--copied .email-actions__copy-check {
  stroke-dashoffset: 0;
  opacity: 1;
  transition:
    stroke-dashoffset 280ms var(--motion-ease-standard) 90ms,
    opacity var(--motion-duration-feedback) var(--motion-ease-standard) 90ms;
}

.email-actions__copy-anchor {
  position: relative;
  display: inline-flex;
}

.email-actions__feedback {
  position: absolute;
  right: 0;
  bottom: calc(100% + var(--space-2));
  z-index: 4;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--public-text-inverse);
  background: var(--public-text-primary);
  font-size: var(--font-size-sm);
  white-space: nowrap;
  animation: email-feedback-in var(--motion-duration-state) var(--motion-ease-standard);
}

.email-actions__feedback--failed {
  background: var(--public-status-paused);
}

@keyframes email-feedback-in {
  from {
    opacity: 0;
    transform: translateY(0.25rem);
  }
}

@media (prefers-reduced-motion: reduce) {
  .email-actions__mark,
  .email-actions__copy-clip,
  .email-actions__copy-check,
  .email-actions__mark--copied .email-actions__copy-clip,
  .email-actions__mark--copied .email-actions__copy-check,
  .email-actions__feedback {
    animation: none;
    transition: none;
  }
}
</style>
