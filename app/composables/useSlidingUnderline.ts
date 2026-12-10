import type { Ref } from 'vue'

export function useSlidingUnderline(
  track: Readonly<Ref<HTMLElement | null>>,
  line: Readonly<Ref<HTMLElement | null>>,
  targetSelector: () => string,
) {
  const position = shallowRef<{ left: number, right: number, direction?: 'left' | 'right' | undefined }>()

  function update(animate: boolean) {
    const container = track.value
    const target = container?.querySelector<HTMLElement>(targetSelector())
    if (!container?.clientWidth || !target?.getClientRects().length) {
      position.value = undefined
      return
    }

    const trackBounds = container.getBoundingClientRect()
    const targetBounds = target.getBoundingClientRect()
    const left = targetBounds.left - trackBounds.left
    const right = trackBounds.right - targetBounds.right
    if (position.value?.left === left && position.value.right === right) return

    const rendered = animate && position.value && line.value?.getBoundingClientRect()
    const direction = rendered
      ? (targetBounds.left + targetBounds.right >= rendered.left + rendered.right ? 'right' : 'left')
      : undefined
    position.value = { left, right, direction }
  }

  watch(targetSelector, () => update(true), { flush: 'post' })
  watch(track, (container, _, onCleanup) => {
    if (!container) return
    const observer = new ResizeObserver(() => update(false))
    observer.observe(container)
    for (const item of container.children) {
      if (item !== line.value) observer.observe(item)
    }
    update(false)
    onCleanup(() => observer.disconnect())
  }, { flush: 'post' })

  return {
    position,
    lineStyle: computed(() => position.value && {
      '--underline-left': `${position.value.left}px`,
      '--underline-right': `${position.value.right}px`,
    }),
  }
}
