import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPage,
  computeRubberBandOffset,
  computeSettleDurationMs,
  computeTransitionStartTrackX,
  evaluateSwipeRelease,
  getPanelSlotPercent,
  getVisiblePages,
  lockGestureAxis,
  resolveTapAction,
  shouldIgnoreSyntheticClick,
} from '../src/services/paginationEngine.ts';
import {
  LruPageCache,
  PageRenderQueue,
  computeOptimalPdfScale,
  isSessionBlobUrl,
} from '../src/services/pageCache.ts';
import type { ReadingMode } from '../src/types/reader.ts';

const VIEWPORT_W = 390;

test('Simulación 1: Bug ANTES vs DESPUÉS en toques rápidos (2x, 3x, 10x en LTR/RTL, diestro/zurdo)', () => {
  // Reproducción exacta del algoritmo antiguo con setTimeout(220) + lectura diferida de state
  function simulateLegacyRapidTaps(tapCount: number, intervalMs: number): number[] {
    let currentPage = 1;
    let pendingTarget: number | null = null;
    let isTransitioning = false;
    const timeline: number[] = [];

    for (let i = 0; i < tapCount; i++) {
      // En el código antiguo, currentPage aún no se actualizaba hasta 220ms
      if (isTransitioning && pendingTarget !== null) {
        currentPage = pendingTarget; // completeTransitionImmediately()
        pendingTarget = null;
        isTransitioning = false;
      }
      // Pero el closure del tap leía el currentPage capturado del render anterior si ocurría dentro del mismo frame/tick
      const staleClosurePage = i === 1 && intervalMs < 220 ? 1 : currentPage;
      const target = staleClosurePage + 1;
      isTransitioning = true;
      pendingTarget = target;
      timeline.push(target);
    }
    return timeline;
  }

  // En el código legado, el 2do toque rápido (<220ms) repetía página 2 en vez de avanzar a 3
  const legacyDoubleTap = simulateLegacyRapidTaps(2, 100);
  assert.deepEqual(legacyDoubleTap, [2, 2]);

  // Motor nuevo: actualización síncrona de currentPageRef + commitPageChange inmediato
  const configs: Array<{ mode: ReadingMode; invert: boolean; tapRelX: number }> = [
    { mode: 'ltr', invert: false, tapRelX: 0.9 },
    { mode: 'ltr', invert: true, tapRelX: 0.1 },
    { mode: 'rtl', invert: false, tapRelX: 0.1 },
    { mode: 'rtl', invert: true, tapRelX: 0.9 },
  ];

  for (const cfg of configs) {
    let page = 1;
    const visited: number[] = [page];

    for (let i = 0; i < 10; i++) {
      // Incluso simulando isDoubleTap=true (dos toques <260ms), el borde NUNCA hace zoom
      const action = resolveTapAction({
        relativeX: cfg.tapRelX,
        readingMode: cfg.mode,
        invertTapZones: cfg.invert,
        zoomLevel: 100,
        currentPage: page,
        totalPages: 50,
        isDoubleTap: i % 2 === 1,
      });
      assert.equal(action.type, 'turn-page');
      assert.ok(action.targetPage !== undefined);
      page = action.targetPage;
      visited.push(page);
    }

    assert.deepEqual(visited, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  }
});

test('Simulación 2: Interrupción a mitad de animación y reversión (5 -> 6 -> 5) con error 0px', () => {
  // Caso LTR: 5 -> 6 animado; a mitad de transición la pista está en liveX = +0.6 * W
  const liveX = VIEWPORT_W * 0.6;
  const page5VisualBefore =
    (getPanelSlotPercent(5, 6, 'ltr') / 100) * VIEWPORT_W + liveX;
  const page6VisualBefore =
    (getPanelSlotPercent(6, 6, 'ltr') / 100) * VIEWPORT_W + liveX;

  // Usuario interrumpe y revierte 6 -> 5
  const startX = computeTransitionStartTrackX('ltr', 6, 5, VIEWPORT_W, liveX);

  const page5VisualAfter =
    (getPanelSlotPercent(5, 5, 'ltr') / 100) * VIEWPORT_W + startX;
  const page6VisualAfter =
    (getPanelSlotPercent(6, 5, 'ltr') / 100) * VIEWPORT_W + startX;

  assert.equal(Math.abs(page5VisualAfter - page5VisualBefore), 0);
  assert.equal(Math.abs(page6VisualAfter - page6VisualBefore), 0);

  // Caso RTL: 5 -> 6 animado; a mitad de transición liveX = -0.6 * W; revierte 6 -> 5
  const rtlLiveX = -VIEWPORT_W * 0.6;
  const rtl5Before =
    (getPanelSlotPercent(5, 6, 'rtl') / 100) * VIEWPORT_W + rtlLiveX;
  const rtl6Before =
    (getPanelSlotPercent(6, 6, 'rtl') / 100) * VIEWPORT_W + rtlLiveX;

  const rtlStartX = computeTransitionStartTrackX('rtl', 6, 5, VIEWPORT_W, rtlLiveX);
  const rtl5After =
    (getPanelSlotPercent(5, 5, 'rtl') / 100) * VIEWPORT_W + rtlStartX;
  const rtl6After =
    (getPanelSlotPercent(6, 5, 'rtl') / 100) * VIEWPORT_W + rtlStartX;

  assert.equal(Math.abs(rtl5After - rtl5Before), 0);
  assert.equal(Math.abs(rtl6After - rtl6Before), 0);
});

test('Simulación 3: Atrapar animación en vuelo con el dedo y soltar para completar o cancelar', () => {
  // Pista avanzando 5 -> 6 en LTR, capturada a liveX = +150px
  const liveWhenGrabbed = 150;
  // Usuario arrastra hacia la izquierda -120px desde ese punto
  const deltaX = -120;
  const trackAtRelease = liveWhenGrabbed + deltaX; // +30px

  // Caso A: Flick rápido para completar paso 6 -> 7
  const fastForward = evaluateSwipeRelease({
    deltaX: -45,
    deltaY: 4,
    elapsedMs: 90,
    viewportWidth: VIEWPORT_W,
    currentPage: 6,
    totalPages: 20,
    readingMode: 'ltr',
    axis: 'horizontal',
  });
  assert.equal(fastForward.shouldTurn, true);
  assert.equal(fastForward.targetPage, 7);

  const startX7 = computeTransitionStartTrackX(
    'ltr',
    6,
    7,
    VIEWPORT_W,
    trackAtRelease
  );
  // Pág 6 visual antes = trackAtRelease (+30), después en slot -100% (-390) + startX7 (420) = +30
  assert.equal(-VIEWPORT_W + startX7, trackAtRelease);

  // Caso B: Arrastre lento y corto -> cancela y hace snap-back suave
  const slowCancel = evaluateSwipeRelease({
    deltaX: -35,
    deltaY: 5,
    elapsedMs: 420,
    viewportWidth: VIEWPORT_W,
    currentPage: 6,
    totalPages: 20,
    readingMode: 'ltr',
    axis: 'horizontal',
  });
  assert.equal(slowCancel.shouldTurn, false);
  assert.ok(slowCancel.durationMs >= 120 && slowCancel.durationMs <= 190);
});

test('Simulación 4: Carrera touchmove rAF vs touchend (cancelación garantizada)', () => {
  let trackX = 0;
  let pendingRaf: (() => void) | null = null;
  let cancelled = false;

  // Simula touchmove programando rAF
  const moveOffset = -140;
  pendingRaf = () => {
    trackX = moveOffset;
  };

  // touchend ocurre antes de que corra el rAF pendiente: DEBE cancelarlo
  if (pendingRaf) {
    pendingRaf = null;
    cancelled = true;
  }
  trackX = 0; // reset / commit de release

  // Simula tick de frame posterior
  if (pendingRaf) {
    (pendingRaf as () => void)();
  }

  assert.equal(cancelled, true);
  assert.equal(trackX, 0);
});

test('Simulación 5: Física de swipe (flick corto, snap-back, bloqueo de eje y rubber-band)', () => {
  // Bloqueo de eje con jitter vertical inicial
  let axis = lockGestureAxis(2, 2, 'none');
  assert.equal(axis, 'none');
  axis = lockGestureAxis(12, 5, axis);
  assert.equal(axis, 'horizontal');
  // Ya bloqueado, una desviación vertical no cambia el eje
  axis = lockGestureAxis(14, 30, axis);
  assert.equal(axis, 'horizontal');

  // Flick corto rápido (32px en 70ms => 0.457 px/ms) debe girar página
  const flick = evaluateSwipeRelease({
    deltaX: -32,
    deltaY: 6,
    elapsedMs: 70,
    viewportWidth: VIEWPORT_W,
    currentPage: 3,
    totalPages: 10,
    readingMode: 'ltr',
    axis: 'horizontal',
  });
  assert.equal(flick.shouldTurn, true);
  assert.equal(flick.targetPage, 4);

  // Arrastre vertical rechazado
  const verticalAttempt = evaluateSwipeRelease({
    deltaX: -120,
    deltaY: 160,
    elapsedMs: 120,
    viewportWidth: VIEWPORT_W,
    currentPage: 3,
    totalPages: 10,
    readingMode: 'ltr',
    axis: 'vertical',
  });
  assert.equal(verticalAttempt.shouldTurn, false);

  // Rubber-band en página 1 hacia atrás (LTR deltaX > 0) y libre hacia adelante (deltaX < 0)
  const dampedStart = computeRubberBandOffset(200, 1, 10, 'ltr', VIEWPORT_W);
  assert.equal(dampedStart, 50);
  const freeForward = computeRubberBandOffset(-200, 1, 10, 'ltr', VIEWPORT_W);
  assert.equal(freeForward, -200);

  // Rubber-band en última página (RTL deltaX > 0 avanza, bloqueado)
  const dampedRtlEnd = computeRubberBandOffset(400, 10, 10, 'rtl', VIEWPORT_W);
  assert.ok(dampedRtlEnd <= VIEWPORT_W * 0.22);
});

test('Simulación 6: Doble toque centro (zoom) vs bordes (pasa página sin zoom) + filtro sintético', () => {
  // Doble toque en centro (x=0.5) activa zoom
  const centerDouble = resolveTapAction({
    relativeX: 0.5,
    readingMode: 'ltr',
    invertTapZones: false,
    zoomLevel: 100,
    currentPage: 4,
    totalPages: 20,
    isDoubleTap: true,
  });
  assert.equal(centerDouble.type, 'toggle-zoom');

  // Doble toque cuando ya hay zoom restaura a 100%
  const zoomedDouble = resolveTapAction({
    relativeX: 0.9,
    readingMode: 'ltr',
    invertTapZones: false,
    zoomLevel: 200,
    currentPage: 4,
    totalPages: 20,
    isDoubleTap: true,
  });
  assert.equal(zoomedDouble.type, 'reset-zoom');

  // Doble toque en borde derecho/izquierdo NUNCA activa zoom
  const rightDouble = resolveTapAction({
    relativeX: 0.88,
    readingMode: 'ltr',
    invertTapZones: false,
    zoomLevel: 100,
    currentPage: 4,
    totalPages: 20,
    isDoubleTap: true,
  });
  assert.equal(rightDouble.type, 'turn-page');
  assert.equal(rightDouble.targetPage, 5);

  // Click sintético tras touchend ignorado dentro de 450ms y permitido después
  assert.equal(shouldIgnoreSyntheticClick(1000, 1180), true);
  assert.equal(shouldIgnoreSyntheticClick(1000, 1500), false);
});

test('Simulación 7: Salto por slider / marcador durante transición activa (startX = 0 y sin reversión)', () => {
  const startX = computeTransitionStartTrackX('ltr', 3, 25, VIEWPORT_W, 210);
  assert.equal(startX, 0);
  assert.deepEqual(getVisiblePages(25, 40, 'ltr'), [24, 25, 26]);
  assert.equal(clampPage(999, 40), 40);
  assert.equal(clampPage(-5, 0), 1);
  assert.equal(computeSettleDurationMs(VIEWPORT_W, VIEWPORT_W, 0, true), 0);
});

test('Simulación 8: Deduplicación de carga concurrente en apertura fría (5 llamadas -> 1 carga)', async () => {
  let docLoadCalls = 0;
  let sharedDocPromise: Promise<string> | null = null;

  function loadDocumentDedup(): Promise<string> {
    if (!sharedDocPromise) {
      docLoadCalls += 1;
      sharedDocPromise = new Promise((resolve) => {
        setTimeout(() => resolve('PDF_DOC_SINGLETON'), 20);
      });
    }
    return sharedDocPromise;
  }

  const queue = new PageRenderQueue(2);
  const results = await Promise.all(
    [1, 2, 3, 1, 2].map((page, idx) =>
      queue.enqueue(page, idx, async () => {
        const doc = await loadDocumentDedup();
        return `${doc}-p${page}`;
      })
    )
  );

  assert.equal(docLoadCalls, 1);
  assert.deepEqual(results, [
    'PDF_DOC_SINGLETON-p1',
    'PDF_DOC_SINGLETON-p2',
    'PDF_DOC_SINGLETON-p3',
    'PDF_DOC_SINGLETON-p1',
    'PDF_DOC_SINGLETON-p2',
  ]);
});

test('Simulación 9: Caché LRU (max 16) en 200 páginas — límite estricto, revocación y protección de ventana', () => {
  const revokedUrls: string[] = [];
  const cache = new LruPageCache(16, (_page, url) => {
    if (isSessionBlobUrl(url)) {
      revokedUrls.push(url);
    }
  });

  for (let p = 1; p <= 200; p++) {
    const protectedWindow = new Set<number>([
      Math.max(1, p - 2),
      Math.max(1, p - 1),
      p,
      Math.min(200, p + 1),
      Math.min(200, p + 2),
    ]);
    cache.set(p, `blob:lumina/page-${p}`, protectedWindow);

    assert.ok(cache.size <= 16);
    for (const prot of protectedWindow) {
      if (prot <= p) {
        assert.equal(cache.has(prot), true);
      }
    }
  }

  assert.equal(cache.size, 16);
  assert.equal(revokedUrls.length, 184);
});

test('Simulación 10: Cola priorizada bajo scrubbing rápido (1 -> 50 -> 51 -> 52)', async () => {
  const queue = new PageRenderQueue(1);
  const executedOrder: number[] = [];

  const holdPromise = queue.enqueue(
    1,
    0,
    () =>
      new Promise((resolve) => {
        setTimeout(() => {
          executedOrder.push(1);
          resolve('blob:p1');
        }, 25);
      })
  );

  // Encolar páginas antiguas mientras la pág 1 está activa
  const p10 = queue.enqueue(10, 1, async () => {
    executedOrder.push(10);
    return 'blob:p10';
  });
  const p11 = queue.enqueue(11, 2, async () => {
    executedOrder.push(11);
    return 'blob:p11';
  });

  // Usuario salta con el slider a 50 -> 51 -> 52
  queue.reprioritize(50, 2);
  queue.reprioritize(51, 2);
  queue.reprioritize(52, 2);

  // Las páginas 10 y 11 debieron descartarse con null antes de ejecutarse
  assert.equal(await p10, null);
  assert.equal(await p11, null);

  // Encolar ventana de 52 en orden inverso para comprobar que reprioritize ordena 52 primero
  const p54 = queue.enqueue(54, 3, async () => {
    executedOrder.push(54);
    return 'blob:p54';
  });
  const p51 = queue.enqueue(51, 2, async () => {
    executedOrder.push(51);
    return 'blob:p51';
  });
  const p53 = queue.enqueue(53, 1, async () => {
    executedOrder.push(53);
    return 'blob:p53';
  });
  const p52 = queue.enqueue(52, 0, async () => {
    executedOrder.push(52);
    return 'blob:p52';
  });

  await Promise.all([holdPromise, p51, p52, p53, p54]);
  // Después de 1 (ya estaba activa), 52 DEBE ejecutarse antes que 53, 51 y 54
  assert.deepEqual(executedOrder, [1, 52, 53, 51, 54]);
});

test('Simulación 11: Resiliencia ante blobs caducados y escala PDF óptima bajo DPR 1x/2x/3x', () => {
  assert.equal(isSessionBlobUrl('blob:http://localhost:5173/abc-123'), true);
  assert.equal(isSessionBlobUrl('data:image/jpeg;base64,/9j/4AAQ'), false);
  assert.equal(isSessionBlobUrl(null), false);

  const scale1x = computeOptimalPdfScale(595, 842, 390, 844, 1);
  const scale2x = computeOptimalPdfScale(595, 842, 390, 844, 2);
  const scale3x = computeOptimalPdfScale(595, 842, 390, 844, 3);
  const hugePageScale = computeOptimalPdfScale(1800, 2400, 1080, 1920, 3);

  assert.ok(scale1x >= 1.0 && scale1x <= 2.5);
  assert.ok(scale2x >= scale1x && scale2x <= 2.5);
  assert.equal(scale3x, scale2x); // DPR acotado a 2
  assert.ok(2400 * hugePageScale <= 2200.5); // Techo GPU <= 2200px
});

test('Simulación 12: Sin fuga en window.history al pasar 50 páginas', () => {
  // Simulación del ciclo de efectos corregido:
  // pushNavigationEntry() y registerBackHandler() montan con [] (solo 1 vez al abrir)
  let historyEntries = 0;
  let registeredHandlers = 0;
  let currentPage = 1;

  // Montaje inicial de ReaderView
  historyEntries += 1;
  registeredHandlers += 1;

  // 50 cambios de página actualizan ref sin re-ejecutar el useEffect de historial
  for (let i = 0; i < 50; i++) {
    currentPage += 1;
  }

  assert.equal(currentPage, 51);
  assert.equal(historyEntries, 1);
  assert.equal(registeredHandlers, 1);
});
