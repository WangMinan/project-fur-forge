<script setup lang="ts">
import type PhotoSwipe from 'photoswipe'
import type { Bounds, SlideData } from 'photoswipe'
import { LayoutGroup, Motion, MotionConfig } from 'motion-v'
import type { PublicWorkGalleryItemDto } from '~~/shared/types/contracts'
const { t } = usePublicI18n()

/**
 * 作品详情图集：主图 + 有序缩略图，只消费公开 detail 衍生图。
 * SSR 直接渲染第一张；点图放大复用 PhotoSwipe（MIT），缩略图选中框复用 motion-v（MIT）。
 */
const props = defineProps<{
  gallery: PublicWorkGalleryItemDto[]
  initialAssetId?: string | undefined
  workName: string
}>()

function initialIndex() {
  const index = props.gallery.findIndex(item => item.assetId === props.initialAssetId)
  return index >= 0 ? index : 0
}

const activeIndex = shallowRef(initialIndex())
const transitionDirection = shallowRef<'next' | 'prev'>('next')
const mediaTransitionName = computed(() => `public-media-${transitionDirection.value}`)
const isSingle = computed(() => props.gallery.length === 1)
const stageRef = useTemplateRef<HTMLElement>('stage')
const zoomButtonRef = useTemplateRef<HTMLButtonElement>('zoomButton')
const thumbsRef = useTemplateRef<HTMLElement>('thumbs')
const thumbGroupId = useId()
const thumbFrameId = `work-gallery-thumb-frame-${thumbGroupId}`
const prefersReducedMotion = shallowRef(false)
const lightboxLoadFailed = shallowRef(false)
let reducedMotionQuery: MediaQueryList | null = null
let pointerStart: { pointerId: number, x: number, y: number } | null = null
let suppressNextClick = false
let suppressClickTimer: ReturnType<typeof setTimeout> | null = null
let activeLightbox: PhotoSwipe | null = null
let lightboxOpening = false
let lightboxGeneration = 0

const thumbFrameTransition = computed(() => (
  prefersReducedMotion.value
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 460, damping: 34, mass: 0.75 }
))

function updateReducedMotion() {
  prefersReducedMotion.value = Boolean(reducedMotionQuery?.matches)
}

function selectImage(index: number, direction: 'next' | 'prev' = index > activeIndex.value ? 'next' : 'prev') {
  if (index === activeIndex.value) return
  transitionDirection.value = direction
  activeIndex.value = index
}

function clearSuppressedClick() {
  suppressNextClick = false
  if (suppressClickTimer) {
    clearTimeout(suppressClickTimer)
    suppressClickTimer = null
  }
}

function onPointerDown(event: PointerEvent) {
  clearSuppressedClick()
  pointerStart = event.isPrimary && event.pointerType === 'touch' && props.gallery.length > 1
    ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
    : null
}

function onPointerUp(event: PointerEvent) {
  const start = pointerStart
  pointerStart = null
  if (!start || start.pointerId !== event.pointerId) return
  const direction = resolveSwipeDirection(event.clientX - start.x, event.clientY - start.y)
  if (direction === 'next' || direction === 'prev') {
    suppressNextClick = true
    if (suppressClickTimer) clearTimeout(suppressClickTimer)
    suppressClickTimer = setTimeout(clearSuppressedClick, 350)
    if (direction === 'next') selectImage(nextSlideIndex(activeIndex.value, props.gallery.length), direction)
    else selectImage(prevSlideIndex(activeIndex.value, props.gallery.length), direction)
  }
}

function containBounds(container: DOMRect, width: number, height: number): Bounds {
  if (!container.width || !container.height || !width || !height) {
    return { x: container.left, y: container.top, w: container.width }
  }
  const containerRatio = container.width / container.height
  const imageRatio = width / height
  const renderedWidth = imageRatio > containerRatio
    ? container.width
    : container.height * imageRatio
  const renderedHeight = imageRatio > containerRatio
    ? container.width / imageRatio
    : container.height
  return {
    x: container.left + (container.width - renderedWidth) / 2,
    y: container.top + (container.height - renderedHeight) / 2,
    w: renderedWidth,
  }
}

function getStageThumbBounds(index: number): Bounds | undefined {
  const stage = stageRef.value
  const item = props.gallery[index]
  const fallback = item?.sources.fallback.at(-1)
  if (!stage || !fallback) return undefined
  if (isSingle.value) {
    const img = stage.querySelector<HTMLImageElement>('img')
    if (img) return containBounds(img.getBoundingClientRect(), fallback.width, fallback.height)
  }
  return containBounds(stage.getBoundingClientRect(), fallback.width, fallback.height)
}

function buildLightboxSlides(): SlideData[] {
  const currentImg = stageRef.value?.querySelector<HTMLImageElement>('img')
  const currentRenderedSrc = currentImg?.currentSrc || currentImg?.src
  return props.gallery.map((item, index) => {
    const fallback = item.sources.fallback.at(-1)
    const bestWebp = item.sources.webp.at(-1)
    const src = fallback?.src ?? bestWebp?.src ?? ''
    const srcset = buildSrcset(item.sources.webp.length ? item.sources.webp : item.sources.fallback)
    return {
      src,
      srcset,
      msrc: index === activeIndex.value && currentRenderedSrc ? currentRenderedSrc : undefined,
      width: fallback?.width ?? bestWebp?.width ?? 1600,
      height: fallback?.height ?? bestWebp?.height ?? 1200,
      alt: item.alt,
    }
  })
}

async function openLightbox(restoreEl?: HTMLElement | null) {
  if (lightboxOpening || activeLightbox || props.gallery.length === 0) return
  const generation = lightboxGeneration
  lightboxOpening = true
  lightboxLoadFailed.value = false
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const returnFocusTarget = restoreEl ?? null
  try {
    const [{ default: PhotoSwipeCtor }] = await Promise.all([
      import('photoswipe'),
      import('photoswipe/style.css'),
    ])
    if (generation !== lightboxGeneration || !stageRef.value?.isConnected) return
    const pswp = new PhotoSwipeCtor({
      dataSource: buildLightboxSlides(),
      index: activeIndex.value,
      bgOpacity: 0.92,
      loop: props.gallery.length > 2,
      wheelToZoom: true,
      pinchToClose: true,
      closeOnVerticalDrag: true,
      escKey: true,
      arrowKeys: true,
      returnFocus: false,
      showAnimationDuration: reduceMotion ? 0 : 300,
      hideAnimationDuration: reduceMotion ? 0 : 260,
      zoomAnimationDuration: reduceMotion ? 0 : 260,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      closeTitle: t('ui.closeLightbox'),
      zoomTitle: t('ui.zoomLightbox'),
      arrowPrevTitle: t('ui.previousImage'),
      arrowNextTitle: t('ui.nextImage'),
      errorMsg: t('ui.lightboxLoadError'),
    })
    const openingBounds = getStageThumbBounds(activeIndex.value)
    if (openingBounds) {
      pswp.addFilter('thumbBounds', (bounds, _itemData, index) => getStageThumbBounds(index) ?? bounds ?? openingBounds)
    }
    pswp.on('change', () => {
      if (pswp.currIndex !== activeIndex.value && pswp.currIndex >= 0 && pswp.currIndex < props.gallery.length) {
        activeIndex.value = pswp.currIndex
      }
    })
    pswp.on('destroy', () => {
      if (activeLightbox !== pswp) return
      activeLightbox = null
      if (returnFocusTarget?.isConnected) {
        returnFocusTarget.focus({ preventScroll: true })
      }
    })
    activeLightbox = pswp
    pswp.init()
  }
  catch {
    if (generation !== lightboxGeneration) return
    activeLightbox?.destroy()
    lightboxLoadFailed.value = true
  }
  finally {
    if (generation === lightboxGeneration) lightboxOpening = false
  }
}

function resetLightbox() {
  lightboxGeneration += 1
  lightboxOpening = false
  lightboxLoadFailed.value = false
  const lightbox = activeLightbox
  activeLightbox = null
  lightbox?.destroy()
}

function onStageClick(event: MouseEvent) {
  if (suppressNextClick) {
    clearSuppressedClick()
    return
  }
  if ((event.target as HTMLElement | null)?.closest('.work-gallery__zoom-btn')) return
  void openLightbox(event.detail === 0 ? zoomButtonRef.value : null)
}

function revealActiveThumbnail() {
  const strip = thumbsRef.value
  const selected = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (!strip || !selected) return
  const bounds = strip.getBoundingClientRect()
  const item = selected.getBoundingClientRect()
  strip.scrollBy({
    left: Math.min(0, item.left - bounds.left) + Math.max(0, item.right - bounds.right),
    top: Math.min(0, item.top - bounds.top) + Math.max(0, item.bottom - bounds.bottom),
    behavior: 'instant',
  })
}

watch(activeIndex, revealActiveThumbnail, { flush: 'post' })
onMounted(() => {
  reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  updateReducedMotion()
  reducedMotionQuery.addEventListener('change', updateReducedMotion)
  revealActiveThumbnail()
  window.addEventListener('resize', revealActiveThumbnail)
})
onBeforeUnmount(() => {
  reducedMotionQuery?.removeEventListener('change', updateReducedMotion)
  clearSuppressedClick()
  resetLightbox()
  window.removeEventListener('resize', revealActiveThumbnail)
})

/**
 * T34-F2：同一组件复用到上一件/下一件作品时，必须把选中项校正回有效范围，
 * 否则第二张缩略图的索引会带到只有一张图的下一件作品上。
 */
const galleryIdentity = computed(() =>
  props.gallery.map(item => item.assetId).join('|'))

watch(galleryIdentity, () => {
  resetLightbox()
  activeIndex.value = initialIndex()
})

watch(() => props.gallery.length, (length) => {
  if (activeIndex.value > length - 1) {
    activeIndex.value = length > 0 ? length - 1 : 0
  }
})

const activeItem = computed(() => props.gallery[activeIndex.value] ?? props.gallery[0])

/**
 * 方向由公开衍生图的固有 width/height 决定：
 * 横图使用宽舞台，竖图限宽并居中，占位背景只覆盖图片矩形附近。
 */
const activeOrientation = computed(() => {
  const image = activeItem.value?.sources.fallback.at(-1)
  if (!image) {
    return 'landscape'
  }
  return image.height > image.width ? 'portrait' : 'landscape'
})

const activeImageStyle = computed(() => {
  const image = activeItem.value?.sources.fallback.at(-1)
  const ratio = image ? image.width / image.height : 4 / 3
  return {
    '--gallery-aspect-ratio': String(ratio),
    aspectRatio: isSingle.value && image ? `${image.width} / ${image.height}` : 'auto',
  }
})
</script>

<template>
  <div
    class="work-gallery"
    :class="{ 'work-gallery--single': isSingle }"
    data-testid="work-gallery"
  >
    <div
      ref="stage"
      class="work-gallery__stage"
      :class="`work-gallery__stage--${activeOrientation}`"
      :data-orientation="activeOrientation"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointercancel="pointerStart = null"
      @click="onStageClick"
    >
      <!--
        切换主图时做淡入淡出。out-in 会先等旧图移出再放新图，中间露出占位底色；
        默认的同时模式让两张图重叠交叉淡化，视觉上是一次连续过渡。
      -->
      <Transition :name="mediaTransitionName">
        <ResponsivePicture
          v-if="activeItem"
          :key="activeItem.assetId"
          class="work-gallery__image"
          :sources="activeItem.sources"
          :alt="activeItem.alt"
          :style="activeImageStyle"
          loading="eager"
          fetchpriority="high"
          sizes="(min-width: 1024px) 58vw, 100vw"
        />
      </Transition>
      <button
        v-if="activeItem"
        ref="zoomButton"
        type="button"
        class="work-gallery__zoom-btn"
        :aria-label="t('ui.zoomImage')"
        @click.stop="openLightbox(zoomButtonRef)"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5M11 8v6M8 11h6" />
        </svg>
      </button>
      <p v-if="lightboxLoadFailed" class="work-gallery__zoom-error" role="status">
        {{ t('ui.lightboxLoadError') }}
      </p>
    </div>

    <MotionConfig v-if="gallery.length > 1" reduced-motion="user">
      <LayoutGroup :id="thumbGroupId">
        <div
          ref="thumbs"
          class="work-gallery__thumbs"
          role="group"
          :aria-label="t('count.gallery', { name: workName, count: gallery.length })"
        >
          <button
            v-for="(media, index) in gallery"
            :key="media.assetId"
            type="button"
            class="work-gallery__thumb"
            :aria-pressed="index === activeIndex"
            :aria-label="t('count.viewImage', { index: index + 1, count: gallery.length })"
            @click="selectImage(index)"
          >
            <ResponsivePicture
              :sources="media.thumbnailSources ?? media.sources"
              :alt="index === activeIndex ? media.alt : ''"
              sizes="96px"
            />
            <Motion
              v-if="index === activeIndex"
              as="span"
              class="work-gallery__thumb-frame"
              :layout-id="thumbFrameId"
              :transition="thumbFrameTransition"
              aria-hidden="true"
            />
          </button>
        </div>
      </LayoutGroup>
    </MotionConfig>
  </div>
</template>

<style scoped>
.work-gallery {
  --gallery-stage-height: clamp(18rem, 58svh, 34rem);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  align-items: flex-start;
  gap: var(--space-3);
}

.work-gallery__stage {
  position: relative;
  width: 100%;
  height: var(--gallery-stage-height);
  min-width: 0;
  overflow: hidden;
  background: var(--public-media-canvas);
  border-radius: var(--radius-image);
  touch-action: pan-y pinch-zoom;
  cursor: zoom-in;
}

.work-gallery__zoom-btn {
  position: absolute;
  right: var(--space-3);
  bottom: var(--space-3);
  z-index: 3;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  padding: 0;
  border: 1px solid rgb(255 255 255 / 0.28);
  border-radius: var(--radius-full);
  color: var(--public-text-inverse);
  background: rgb(17 20 25 / 0.56);
  backdrop-filter: blur(8px);
  cursor: zoom-in;
  opacity: 0.88;
  transition:
    opacity var(--motion-duration-feedback) var(--motion-ease-standard),
    background-color var(--motion-duration-feedback) var(--motion-ease-standard),
    transform var(--motion-duration-feedback) var(--motion-ease-playful);
}

.work-gallery__zoom-btn:hover {
  opacity: 1;
  background: rgb(17 20 25 / 0.78);
}

.work-gallery__zoom-error {
  position: absolute;
  right: var(--space-3);
  bottom: calc(2.75rem + 2 * var(--space-3));
  z-index: 3;
  max-width: calc(100% - 2 * var(--space-3));
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-ui);
  color: var(--public-text-primary);
  background: var(--public-bg-primary);
  font-size: var(--font-size-sm);
}

.work-gallery__zoom-btn:active {
  transform: scale(0.95);
}

.work-gallery__zoom-btn:focus-visible {
  opacity: 1;
  outline: 3px solid var(--public-focus-ring);
  outline-offset: 2px;
}

@media (prefers-reduced-transparency: reduce) {
  .work-gallery__zoom-btn {
    background: rgb(17 20 25 / 0.88);
    backdrop-filter: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .work-gallery__zoom-btn {
    transition: none;
  }

  .work-gallery__zoom-btn:active {
    transform: none;
  }
}

.work-gallery:not(.work-gallery--single) .work-gallery__stage {
  box-shadow: var(--public-media-shadow-low);
}

.work-gallery__stage :deep(.work-gallery__image) {
  position: absolute;
  inset: 0;
}

.work-gallery__stage :deep(.work-gallery__image) {
  width: 100%;
  height: 100%;
}

.work-gallery__stage :deep(.responsive-picture__image) {
  width: 100%;
  height: 100%;
  object-fit: contain;
  border-radius: var(--radius-image);
}

.work-gallery--single .work-gallery__stage {
  position: relative;
  display: grid;
  place-items: center;
  height: auto;
  overflow: visible;
  background: transparent;
}

.work-gallery--single .work-gallery__stage :deep(.work-gallery__image) {
  position: static;
  inset: auto;
  width: min(
    100%,
    calc(clamp(20rem, calc(100vh - 15rem), 46rem) * var(--gallery-aspect-ratio))
  );
  height: auto;
  overflow: hidden;
  background: var(--image-placeholder);
  border-radius: var(--radius-image);
  box-shadow: var(--public-media-shadow-low);
}

.work-gallery__thumbs {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: var(--space-2);
}

@media (max-width: 767px) {
  .work-gallery {
    --gallery-stage-height: clamp(17rem, 92vw, 24rem);
  }

  .work-gallery__thumbs {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: thin;
  }

}

@media (min-width: 768px) {
  .work-gallery {
    --gallery-stage-height: clamp(24rem, calc(100svh - 20rem), 38rem);
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-4);
  }

  .work-gallery--single {
    grid-template-columns: minmax(0, 1fr);
  }

  .work-gallery__thumbs {
    flex-direction: column;
    flex-wrap: nowrap;
    max-height: var(--gallery-stage-height);
    overflow-y: auto;
    scrollbar-width: none;
  }

  .work-gallery__thumbs::-webkit-scrollbar {
    display: none;
  }
}

.work-gallery__thumb {
  position: relative;
  flex-shrink: 0;
  width: 4.5rem;
  min-height: 2.75rem;
  height: auto;
  aspect-ratio: 1;
  padding: 0;
  background: var(--image-placeholder);
  border: 0;
  border-radius: var(--radius-xs);
  cursor: pointer;
  overflow: visible;
}

.work-gallery__thumb :deep(.responsive-picture) {
  aspect-ratio: 1;
  height: 100%;
  border-radius: inherit;
  overflow: hidden;
}

.work-gallery__thumb :deep(.responsive-picture__image) {
  height: 100%;
  object-fit: cover;
}

.work-gallery__thumb::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px solid transparent;
  border-radius: inherit;
  pointer-events: none;
  transition: border-color var(--motion-duration-feedback) var(--motion-ease-standard);
}

.work-gallery__thumb:hover::after {
  border-color: var(--public-accent-decorative);
}

.work-gallery__thumb:focus-visible {
  outline: 3px solid var(--public-focus-ring);
  outline-offset: -3px;
}

.work-gallery__thumb:active::after {
  border-color: var(--public-accent-active);
}

.work-gallery__thumb-frame {
  position: absolute;
  inset: 0;
  z-index: 2;
  border: 2px solid var(--public-accent-primary);
  border-radius: inherit;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .work-gallery__thumb::after {
    transition: none;
  }
}

@media (max-width: 767px) {
  .work-gallery__thumb {
    flex: 0 0 clamp(3.5rem, 16vw, 4.5rem);
    width: clamp(3.5rem, 16vw, 4.5rem);
  }
}

@media (min-width: 768px) {
  .work-gallery__thumb {
    width: 5.5rem;
    height: 5.5rem;
  }
}
</style>
