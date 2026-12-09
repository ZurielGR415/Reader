import type { ReadingMode } from '../types/reader.ts';

export type SwipeDirection = 'left' | 'right';
export type GestureAxis = 'none' | 'horizontal' | 'vertical';
export type TapZone = 'left' | 'center' | 'right';

export interface TapAction {
  type: 'none' | 'toggle-hud' | 'toggle-zoom' | 'reset-zoom' | 'turn-page';
  targetPage?: number;
  direction?: SwipeDirection;
}

export interface SwipeReleaseDecision {
  shouldTurn: boolean;
  targetPage: number;
  direction: SwipeDirection | null;
  durationMs: number;
}

export function clampPage(page: number, totalPages: number): number {
  const safeTotal = Math.max(1, Math.floor(Number.isFinite(totalPages) ? totalPages : 1));
  const safePage = Math.floor(Number.isFinite(page) ? page : 1);
  return Math.min(Math.max(1, safePage), safeTotal);
}

export function getSlideDirectionForDelta(
  readingMode: ReadingMode,
  deltaPage: number
): SwipeDirection {
  if (readingMode === 'rtl') {
    return deltaPage > 0 ? 'right' : 'left';
  }
  return deltaPage > 0 ? 'left' : 'right';
}

export function getVisiblePages(
  currentPage: number,
  totalPages: number,
  readingMode: ReadingMode
): number[] {
  const safeTotal = Math.max(1, totalPages);
  const clamped = clampPage(currentPage, safeTotal);
  const list: number[] = [];

  if (readingMode === 'rtl') {
    if (clamped < safeTotal) list.push(clamped + 1);
    list.push(clamped);
    if (clamped > 1) list.push(clamped - 1);
  } else {
    if (clamped > 1) list.push(clamped - 1);
    list.push(clamped);
    if (clamped < safeTotal) list.push(clamped + 1);
  }

  return list;
}

export function getPanelSlotPercent(
  pageNum: number,
  currentPage: number,
  readingMode: ReadingMode
): number {
  if (pageNum === currentPage) return 0;

  if (readingMode === 'rtl') {
    if (pageNum === currentPage + 1) return -100;
    if (pageNum === currentPage - 1) return 100;
  } else {
    if (pageNum === currentPage - 1) return -100;
    if (pageNum === currentPage + 1) return 100;
  }

  return 0;
}

export function computeTransitionStartTrackX(
  readingMode: ReadingMode,
  fromPage: number,
  toPage: number,
  viewportWidth: number,
  currentLiveTrackX: number
): number {
  const safeWidth = Math.max(1, viewportWidth);
  const deltaPage = toPage - fromPage;

  if (Math.abs(deltaPage) !== 1) {
    return 0;
  }

  const direction = getSlideDirectionForDelta(readingMode, deltaPage);
  const slotShift = direction === 'left' ? safeWidth : -safeWidth;
  const rawStart = slotShift + currentLiveTrackX;
  const maxMagnitude = safeWidth * 1.25;

  if (Math.abs(rawStart) > maxMagnitude) {
    return Math.sign(rawStart) * maxMagnitude;
  }

  return rawStart;
}

export function computeSettleDurationMs(
  remainingPx: number,
  viewportWidth: number,
  releaseVelocityPxPerMs: number,
  reducedMotion: boolean
): number {
  if (reducedMotion) return 0;

  const safeWidth = Math.max(1, viewportWidth);
  const ratio = Math.min(1.25, Math.max(0, Math.abs(remainingPx) / safeWidth));
  const speed = Math.abs(releaseVelocityPxPerMs);
  const velocityBoost = Math.min(80, speed * 55);
  const baseMs = 135 + ratio * 105 - velocityBoost;

  return Math.round(Math.min(240, Math.max(110, baseMs)));
}

export function lockGestureAxis(
  diffX: number,
  diffY: number,
  currentAxis: GestureAxis,
  thresholdPx: number = 8
): GestureAxis {
  if (currentAxis !== 'none') return currentAxis;

  const absX = Math.abs(diffX);
  const absY = Math.abs(diffY);
  if (absX < thresholdPx && absY < thresholdPx) {
    return 'none';
  }

  return absX >= absY * 0.9 ? 'horizontal' : 'vertical';
}

export function computeRubberBandOffset(
  rawDeltaX: number,
  currentPage: number,
  totalPages: number,
  readingMode: ReadingMode,
  viewportWidth: number
): number {
  const safeTotal = Math.max(1, totalPages);
  const safeWidth = Math.max(1, viewportWidth);

  const atStart =
    currentPage <= 1 && (readingMode === 'rtl' ? rawDeltaX < 0 : rawDeltaX > 0);
  const atEnd =
    currentPage >= safeTotal &&
    (readingMode === 'rtl' ? rawDeltaX > 0 : rawDeltaX < 0);

  if (!atStart && !atEnd) {
    return rawDeltaX;
  }

  const maxElastic = safeWidth * 0.22;
  const damped = rawDeltaX * 0.25;
  return Math.sign(damped) * Math.min(Math.abs(damped), maxElastic);
}

export function evaluateSwipeRelease(params: {
  deltaX: number;
  deltaY: number;
  elapsedMs: number;
  viewportWidth: number;
  currentPage: number;
  totalPages: number;
  readingMode: ReadingMode;
  axis: GestureAxis;
  reducedMotion?: boolean;
}): SwipeReleaseDecision {
  const {
    deltaX,
    deltaY,
    elapsedMs,
    viewportWidth,
    currentPage,
    totalPages,
    readingMode,
    axis,
    reducedMotion = false,
  } = params;

  const safeWidth = Math.max(1, viewportWidth);
  const safeTotal = Math.max(1, totalPages);
  const clampedCurrent = clampPage(currentPage, safeTotal);

  if (readingMode === 'vertical' || axis === 'vertical') {
    return {
      shouldTurn: false,
      targetPage: clampedCurrent,
      direction: null,
      durationMs: reducedMotion ? 0 : 150,
    };
  }

  const isHorizontal = axis === 'horizontal' || Math.abs(deltaX) > Math.abs(deltaY) * 0.9;
  const safeElapsed = Math.max(1, elapsedMs);
  const velocity = deltaX / safeElapsed;
  const passedDistance = Math.abs(deltaX) >= safeWidth * 0.22;
  const passedFlick = Math.abs(deltaX) >= 24 && Math.abs(velocity) >= 0.3;

  if (!isHorizontal || (!passedDistance && !passedFlick)) {
    const snapDuration = reducedMotion
      ? 0
      : Math.round(Math.min(190, Math.max(120, 120 + (Math.abs(deltaX) / safeWidth) * 70)));
    return {
      shouldTurn: false,
      targetPage: clampedCurrent,
      direction: null,
      durationMs: snapDuration,
    };
  }

  const deltaPage =
    readingMode === 'rtl' ? (deltaX > 0 ? 1 : -1) : deltaX < 0 ? 1 : -1;
  const targetPage = clampPage(clampedCurrent + deltaPage, safeTotal);

  if (targetPage === clampedCurrent) {
    return {
      shouldTurn: false,
      targetPage: clampedCurrent,
      direction: null,
      durationMs: reducedMotion ? 0 : 160,
    };
  }

  const remainingPx = Math.max(0, safeWidth - Math.abs(deltaX));
  return {
    shouldTurn: true,
    targetPage,
    direction: getSlideDirectionForDelta(readingMode, deltaPage),
    durationMs: computeSettleDurationMs(remainingPx, safeWidth, velocity, reducedMotion),
  };
}

export function resolveTapAction(params: {
  relativeX: number;
  readingMode: ReadingMode;
  invertTapZones: boolean;
  zoomLevel: number;
  currentPage: number;
  totalPages: number;
  isDoubleTap: boolean;
}): TapAction {
  const {
    relativeX,
    readingMode,
    invertTapZones,
    zoomLevel,
    currentPage,
    totalPages,
    isDoubleTap,
  } = params;

  if (zoomLevel > 100) {
    return isDoubleTap ? { type: 'reset-zoom' } : { type: 'toggle-hud' };
  }

  if (readingMode === 'vertical') {
    return isDoubleTap ? { type: 'toggle-zoom' } : { type: 'toggle-hud' };
  }

  const x = Math.min(1, Math.max(0, relativeX));
  const zone: TapZone = x <= 0.3 ? 'left' : x >= 0.7 ? 'right' : 'center';

  if (zone === 'center') {
    return isDoubleTap ? { type: 'toggle-zoom' } : { type: 'toggle-hud' };
  }

  // Lateral zones NEVER trigger zoom so rapid multi-page taps stay responsive
  const isRtl = readingMode === 'rtl';
  const wantsNext = isRtl
    ? invertTapZones
      ? zone === 'right'
      : zone === 'left'
    : invertTapZones
      ? zone === 'left'
      : zone === 'right';

  const deltaPage = wantsNext ? 1 : -1;
  const safeTotal = Math.max(1, totalPages);
  const clampedCurrent = clampPage(currentPage, safeTotal);
  const targetPage = clampPage(clampedCurrent + deltaPage, safeTotal);

  if (targetPage === clampedCurrent) {
    return { type: 'none' };
  }

  return {
    type: 'turn-page',
    targetPage,
    direction: getSlideDirectionForDelta(readingMode, deltaPage),
  };
}

export function shouldIgnoreSyntheticClick(
  lastTouchEndMs: number,
  nowMs: number,
  thresholdMs: number = 450
): boolean {
  if (lastTouchEndMs <= 0) return false;
  return nowMs - lastTouchEndMs < thresholdMs;
}
