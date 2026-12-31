/* ==========================================================================
   Issuu-Style PDF Flipbook Engine (PDF.js + 3D Page Flip + Zoom/Pan)
   - Auto-loads ./assets/magazine.pdf if present
   - Falls back to an 8-page Robb Report Vietnam sample issue
   - Supports instant local PDF upload / drag-and-drop
   ========================================================================== */

const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs';
const PDFJS_WORKER_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs';
const DEFAULT_MANIFEST_URL = './assets/magazine/manifest.json';
const DEFAULT_PDF_URL = './assets/magazine.pdf';

const readerEl = document.getElementById('issuuReader');
const viewportEl = document.getElementById('issuuViewport');
const zoomLayerEl = document.getElementById('issuuZoomLayer');
const bookEl = document.getElementById('flipbookBook');

const pageLeftSlot = document.getElementById('pageLeftSlot');
const pageRightSlot = document.getElementById('pageRightSlot');
const canvasLeft = document.getElementById('canvasLeft');
const canvasRight = document.getElementById('canvasRight');

const flipLeafEl = document.getElementById('flipLeaf');
const canvasLeafFront = document.getElementById('canvasLeafFront');
const canvasLeafBack = document.getElementById('canvasLeafBack');

const prevBtn = document.getElementById('flipPrevBtn');
const nextBtn = document.getElementById('flipNextBtn');
const scrubber = document.getElementById('pageScrubber');
const pageCounter = document.getElementById('pageCounter');

const zoomSlider = document.getElementById('zoomSlider');
const zoomOutBtn = document.getElementById('zoomOutBtn');
const zoomInBtn = document.getElementById('zoomInBtn');
const zoomValueEl = document.getElementById('zoomValue');

const thumbsToggleBtn = document.getElementById('thumbsToggleBtn');
const thumbsOverlay = document.getElementById('issuuThumbsOverlay');
const thumbsCloseBtn = document.getElementById('thumbsCloseBtn');
const thumbsGrid = document.getElementById('issuuThumbsGrid');

const pdfFileInput = document.getElementById('pdfFileInput');
const fullscreenBtn = document.getElementById('fullscreenBtn');
const loaderEl = document.getElementById('issuuLoader');
const loaderTextEl = document.getElementById('issuuLoaderText');

let pdfjsLib = null;
let pdfDoc = null;
let imagePages = null; // Array of pre-rendered page image URLs from manifest.json
let totalPages = 8;
let spreads = [];
let currentSpreadIndex = 0;
let pendingSpreadIndex = 0;
let isFlipping = false;
let flipRunId = 0;
let pageAspectRatio = 0.75;

const mobileQuery = window.matchMedia('(max-width: 640px)');
let isMobileSinglePage = mobileQuery.matches;

// Cache of rendered high-res page canvases/images (1-indexed)
const pageCache = new Map();
const thumbCache = new Map();

// Zoom & Pan state
let zoom = 1;
let panX = 0;
let panY = 0;
let isPanning = false;
let panStartX = 0;
let panStartY = 0;
let panOriginX = 0;
let panOriginY = 0;

/* ==========================================================================
   Spread Calculation (Issuu style: [null, 1], [2, 3], [4, 5], ..., [N, null])
   ========================================================================== */

function buildSpreads(numPages) {
  const list = [];
  if (numPages <= 0) return list;

  // On Mobile (<= 640px), use Single-Page Mode so each page fills the screen clearly
  if (isMobileSinglePage) {
    for (let p = 1; p <= numPages; p++) {
      list.push([null, p]);
    }
    return list;
  }

  // Tablet & Desktop: Front cover single page on the right, then 2-page spreads
  list.push([null, 1]);

  let p = 2;
  while (p <= numPages) {
    if (p === numPages) {
      list.push([p, null]);
      p += 1;
    } else {
      list.push([p, p + 1]);
      p += 2;
    }
  }
  return list;
}

function getSpreadLabel(spread) {
  const [l, r] = spread;
  if (l && r) return `${l}–${r} / ${totalPages}`;
  if (r) return `${r} / ${totalPages}`;
  if (l) return `${l} / ${totalPages}`;
  return `1 / ${totalPages}`;
}

/* ==========================================================================
   PDF.js Loader & Page Renderer
   ========================================================================== */

async function ensurePdfJs() {
  if (pdfjsLib) return pdfjsLib;
  pdfjsLib = await import(PDFJS_CDN);
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
  return pdfjsLib;
}

function setPageAspect(ratio) {
  pageAspectRatio = Math.max(0.55, Math.min(1.15, ratio));
  document.querySelectorAll('.flip-page, .flip-leaf').forEach((el) => {
    el.style.aspectRatio = String(pageAspectRatio);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

async function renderPageToOffscreen(pageNum, scale = 2.0) {
  const cacheKey = imagePages ? `img:${pageNum}` : `${pageNum}@${scale}`;
  if (pageCache.has(cacheKey)) return pageCache.get(cacheKey);

  // Mode 1: Pre-rendered high-res magazine page images (Issuu architecture)
  if (imagePages && imagePages[pageNum - 1]) {
    const img = await loadImageElement(imagePages[pageNum - 1]);
    pageCache.set(cacheKey, img);
    return img;
  }

  // Mode 2: Live PDF.js document (via Mở PDF / drag-and-drop)
  if (pdfDoc) {
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.round(viewport.width);
    offscreen.height = Math.round(viewport.height);
    const ctx = offscreen.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    pageCache.set(cacheKey, offscreen);
    return offscreen;
  }

  // Mode 3: Built-in Robb Report Vietnam Sample Issue Page
  const sampleCanvas = createSampleEditorialPage(pageNum);
  pageCache.set(cacheKey, sampleCanvas);
  return sampleCanvas;
}

function drawOffscreenToCanvas(source, targetCanvas) {
  if (!source) {
    const ctx = targetCanvas.getContext('2d');
    ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    return;
  }
  const w = source.naturalWidth || source.width;
  const h = source.naturalHeight || source.height;
  targetCanvas.width = w;
  targetCanvas.height = h;
  const ctx = targetCanvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
}

/* ==========================================================================
   Built-In 8-Page Robb Report Vietnam Sample Issue (until user PDF is added)
   ========================================================================== */

function createSampleEditorialPage(pageNum) {
  const w = 900;
  const h = 1200;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  const palettes = {
    1: { bg: '#18130e', accent: '#e2a273', text: '#ffffff', tag: 'VOL 11 · 2026', title: 'ROBB REPORT', sub: 'VIETNAM · DIGITAL EDITION', body: 'MẢNH GHÉP HOÀN HẢO · THƯỢNG LƯU' },
    2: { bg: '#f7f5f1', accent: '#a3673b', text: '#161514', tag: 'MỤC LỤC', title: 'Nội dung\nẤn phẩm', sub: '03 · Dấu ấn Nam Phương\n05 · Đồng hồ của năm\n07 · Xe hơi của năm', body: 'Sẵn sàng thay thế bằng file PDF của bạn.' },
    3: { bg: '#211912', accent: '#e2a273', text: '#f8f4ee', tag: 'HIGH JEWELRY', title: 'Dấu ấn\nNam Phương', sub: 'LUALA JEWELRY', body: 'Lấy cảm hứng từ Hoàng hậu Nam Phương, kết nối di sản với nghệ thuật kim hoàn đương đại.' },
    4: { bg: '#f4f2ee', accent: '#a3673b', text: '#1a1917', tag: 'SAVOIR-FAIRE', title: 'Ngọc lục bảo\n& Ngọc trai', sub: 'DI SẢN KIM HOÀN', body: 'Từng đường nét chế tác tinh xảo tôn vinh vẻ đẹp thanh lịch vượt thời gian.' },
    5: { bg: '#12151a', accent: '#d6a478', text: '#ffffff', tag: 'HOROLOGY', title: 'ĐỒNG HỒ\nCỦA NĂM', sub: 'BEST OF THE BEST 2026', body: 'Những tuyệt tác cơ khí định hình chuẩn mực mới của nghệ thuật chế tác Thụy Sĩ.' },
    6: { bg: '#f6f5f2', accent: '#9a6338', text: '#181715', tag: 'TIMEPIECES', title: 'Tinh hoa\nCơ khí', sub: 'CALIBRE & CRAFTSMANSHIP', body: 'Chuyển động hoàn hảo bên trong lớp vỏ kim loại quý đánh bóng thủ công.' },
    7: { bg: '#141416', accent: '#e2a273', text: '#ffffff', tag: 'AUTOMOTIVE', title: 'XE HƠI\nCỦA NĂM', sub: 'PERFORMANCE & LUXURY', body: 'Khi tốc độ, khí động học và nghệ thuật thủ công hội tụ trên từng cung đường.' },
    8: { bg: '#18130e', accent: '#e2a273', text: '#ffffff', tag: 'ROBB REPORT VIETNAM', title: 'Bìa sau\nẤn phẩm', sub: 'VOL 11 - 2026', body: 'Bấm "Mở PDF" ở góc dưới phải hoặc chép file vào assets/magazine.pdf để hiển thị ấn phẩm thật.' },
  };

  const p = palettes[pageNum] || palettes[2];

  // Background
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle decorative editorial frame
  ctx.strokeStyle = p.accent;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, w - 96, h - 96);
  ctx.globalAlpha = 1;

  // Top eyebrow
  ctx.fillStyle = p.accent;
  ctx.font = '500 22px "Lato", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(p.tag, w / 2, 132);

  // Decorative gold rule
  ctx.fillRect(w / 2 - 42, 162, 84, 2);

  // Main title (supports \n)
  ctx.fillStyle = p.text;
  ctx.font = '700 84px "IMV-Mercury Display", Georgia, serif';
  const titleLines = p.title.split('\n');
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, w / 2, 430 + idx * 98);
  });

  // Subtitle
  ctx.fillStyle = p.accent;
  ctx.font = '400 26px "Lato", sans-serif';
  const subLines = p.sub.split('\n');
  subLines.forEach((line, idx) => {
    ctx.fillText(line, w / 2, 680 + idx * 44);
  });

  // Body description wrapped
  ctx.fillStyle = p.text;
  ctx.globalAlpha = 0.78;
  ctx.font = '300 26px "Lato", sans-serif';
  wrapCanvasText(ctx, p.body, w / 2, 890, w - 180, 40);
  ctx.globalAlpha = 1;

  // Page number footer
  ctx.fillStyle = p.accent;
  ctx.font = '400 20px "Lato", sans-serif';
  ctx.fillText(String(pageNum).padStart(2, '0'), w / 2, h - 82);

  return c;
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '';
  let currY = y;
  for (let i = 0; i < words.length; i++) {
    const testLine = line + words[i] + ' ';
    if (ctx.measureText(testLine).width > maxWidth && i > 0) {
      ctx.fillText(line.trim(), x, currY);
      line = words[i] + ' ';
      currY += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line.trim()) ctx.fillText(line.trim(), x, currY);
}

/* ==========================================================================
   Render Spread & 3D Page-Flip Animation
   ========================================================================== */

async function renderSpread(index) {
  currentSpreadIndex = Math.max(0, Math.min(spreads.length - 1, index));
  pendingSpreadIndex = currentSpreadIndex;
  const spread = spreads[currentSpreadIndex];
  const [leftNum, rightNum] = spread;

  bookEl.classList.toggle('is-single-cover', !leftNum && Boolean(rightNum));
  bookEl.classList.toggle('is-single-back', Boolean(leftNum) && !rightNum);

  const [leftCanvas, rightCanvas] = await Promise.all([
    leftNum ? renderPageToOffscreen(leftNum) : Promise.resolve(null),
    rightNum ? renderPageToOffscreen(rightNum) : Promise.resolve(null),
  ]);

  drawOffscreenToCanvas(leftCanvas, canvasLeft);
  drawOffscreenToCanvas(rightCanvas, canvasRight);

  updateUIControls();
  prefetchAdjacentSpreads(currentSpreadIndex);
}

function prefetchAdjacentSpreads(idx) {
  const neighbors = [spreads[idx - 1], spreads[idx + 1]].filter(Boolean);
  neighbors.forEach(([l, r]) => {
    if (l) renderPageToOffscreen(l).catch(() => {});
    if (r) renderPageToOffscreen(r).catch(() => {});
  });
}

async function flipToSpread(targetIndex) {
  const clampedTarget = Math.max(0, Math.min(spreads.length - 1, targetIndex));
  if (clampedTarget === currentSpreadIndex && !isFlipping) return;
  pendingSpreadIndex = clampedTarget;

  // Reset pan offset whenever flipping pages while zoomed so the new spread is centered cleanly
  if (zoom > 1 && (panX !== 0 || panY !== 0)) {
    panX = 0;
    panY = 0;
    applyZoomTransform();
  }

  // If user clicks rapidly during an active flip, cancel the in-flight animation and jump immediately
  const runId = ++flipRunId;
  if (isFlipping) {
    flipLeafEl.classList.remove('is-flipping-next', 'is-flipping-prev');
    bookEl.style.transition = '';
    bookEl.style.opacity = '1';
    isFlipping = false;
    await renderSpread(clampedTarget);
    return;
  }

  const direction = clampedTarget > currentSpreadIndex ? 'next' : 'prev';
  const currentSpread = spreads[currentSpreadIndex];
  const nextSpread = spreads[clampedTarget];

  isFlipping = true;

  // For single-cover / back-cover transitions or direct jump > 1, use quick crisp transition
  const isAdjacent = Math.abs(clampedTarget - currentSpreadIndex) === 1;
  const bothTwoPage =
    currentSpread[0] && currentSpread[1] && nextSpread[0] && nextSpread[1];

  if (!isAdjacent || !bothTwoPage) {
    bookEl.style.transition = 'opacity 0.16s ease';
    bookEl.style.opacity = '0.4';
    await new Promise((r) => setTimeout(r, 120));
    if (runId !== flipRunId) return;
    await renderSpread(clampedTarget);
    bookEl.style.opacity = '1';
    setTimeout(() => {
      if (runId !== flipRunId) return;
      bookEl.style.transition = '';
      isFlipping = false;
    }, 160);
    return;
  }

  // Authentic 3D Page Turn between 2-page spreads
  const frontPageNum = direction === 'next' ? currentSpread[1] : currentSpread[0];
  const backPageNum = direction === 'next' ? nextSpread[0] : nextSpread[1];
  const revealedPageNum = direction === 'next' ? nextSpread[1] : nextSpread[0];

  const [frontOff, backOff, revealedOff] = await Promise.all([
    renderPageToOffscreen(frontPageNum),
    renderPageToOffscreen(backPageNum),
    renderPageToOffscreen(revealedPageNum),
  ]);
  if (runId !== flipRunId) return;

  drawOffscreenToCanvas(frontOff, canvasLeafFront);
  drawOffscreenToCanvas(backOff, canvasLeafBack);

  if (direction === 'next') {
    drawOffscreenToCanvas(revealedOff, canvasRight);
  } else {
    drawOffscreenToCanvas(revealedOff, canvasLeft);
  }

  flipLeafEl.classList.remove('is-flipping-next', 'is-flipping-prev');
  void flipLeafEl.offsetWidth;
  flipLeafEl.classList.add(direction === 'next' ? 'is-flipping-next' : 'is-flipping-prev');

  await new Promise((r) => setTimeout(r, 480));
  if (runId !== flipRunId) return;

  flipLeafEl.classList.remove('is-flipping-next', 'is-flipping-prev');
  await renderSpread(clampedTarget);
  isFlipping = false;
}

function updateUIControls() {
  const spread = spreads[currentSpreadIndex] || [null, 1];
  pageCounter.textContent = getSpreadLabel(spread);
  scrubber.max = String(Math.max(0, spreads.length - 1));
  scrubber.value = String(currentSpreadIndex);

  prevBtn.disabled = currentSpreadIndex <= 0;
  nextBtn.disabled = currentSpreadIndex >= spreads.length - 1;

  // Highlight active spread in thumbnail grid if open
  thumbsGrid.querySelectorAll('.thumb-spread-btn').forEach((btn) => {
    btn.classList.toggle('is-current', Number(btn.dataset.spreadIndex) === currentSpreadIndex);
  });
}

/* ==========================================================================
   Zoom In / Zoom Out & Drag-to-Pan (Issuu Experience)
   ========================================================================== */

function applyZoomTransform() {
  if (zoom <= 1) {
    zoom = 1;
    panX = 0;
    panY = 0;
  } else {
    const maxPanX = (viewportEl.clientWidth * (zoom - 1)) * 0.55;
    const maxPanY = (viewportEl.clientHeight * (zoom - 1)) * 0.55;
    panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
    panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
  }

  zoomLayerEl.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${zoom})`;
  viewportEl.classList.toggle('is-zoomed', zoom > 1);
  zoomSlider.value = String(Math.round(zoom * 100));
  zoomValueEl.textContent = `${Math.round(zoom * 100)}%`;
}

function setZoomPercent(pct) {
  zoom = Math.max(1, Math.min(2.6, pct / 100));
  applyZoomTransform();
}

zoomSlider.addEventListener('input', (e) => {
  setZoomPercent(Number(e.target.value));
});

zoomInBtn.addEventListener('click', () => {
  setZoomPercent(Math.round(zoom * 100) + 25);
});

zoomOutBtn.addEventListener('click', () => {
  setZoomPercent(Math.round(zoom * 100) - 25);
});

// Double-click book to toggle 180% zoom like Issuu
bookEl.addEventListener('dblclick', () => {
  setZoomPercent(zoom > 1.05 ? 100 : 180);
});

// Ctrl/Cmd + Mouse Wheel zoom over viewport
viewportEl.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 15 : -15;
      setZoomPercent(Math.round(zoom * 100) + delta);
    }
  },
  { passive: false }
);

// Drag-to-pan when zoomed > 100%
viewportEl.addEventListener('pointerdown', (e) => {
  if (zoom <= 1) return;
  isPanning = true;
  panStartX = e.clientX;
  panStartY = e.clientY;
  panOriginX = panX;
  panOriginY = panY;
  viewportEl.classList.add('is-dragging');
  viewportEl.setPointerCapture(e.pointerId);
});

viewportEl.addEventListener('pointermove', (e) => {
  if (!isPanning) return;
  panX = panOriginX + (e.clientX - panStartX);
  panY = panOriginY + (e.clientY - panStartY);
  applyZoomTransform();
});

viewportEl.addEventListener('pointerup', (e) => {
  if (!isPanning) return;
  isPanning = false;
  viewportEl.classList.remove('is-dragging');
  try {
    viewportEl.releasePointerCapture(e.pointerId);
  } catch {}
});

// Touch swipe left/right on Mobile & Tablet when not zoomed (native magazine feel)
let touchStartX = 0;
let touchStartY = 0;
viewportEl.addEventListener(
  'touchstart',
  (e) => {
    if (zoom > 1 || e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  },
  { passive: true }
);

viewportEl.addEventListener(
  'touchend',
  (e) => {
    if (zoom > 1 || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) flipToSpread(pendingSpreadIndex + 1);
      else flipToSpread(pendingSpreadIndex - 1);
    }
  },
  { passive: true }
);

// Seamlessly switch between Single-Page (Mobile <= 640px) and 2-Page Spread (Tablet/Desktop)
mobileQuery.addEventListener('change', async (e) => {
  const currentSpread = spreads[currentSpreadIndex] || [null, 1];
  const anchorPage = currentSpread[0] || currentSpread[1] || 1;
  isMobileSinglePage = e.matches;
  spreads = buildSpreads(totalPages);
  thumbsGrid.innerHTML = '';
  const nextIdx = spreads.findIndex(([l, r]) => l === anchorPage || r === anchorPage);
  await renderSpread(nextIdx >= 0 ? nextIdx : 0);
});

/* ==========================================================================
   Click Pages, Arrows, Scrubber, Thumbnails & Fullscreen
   ========================================================================== */

pageLeftSlot.addEventListener('click', () => {
  if (zoom > 1) return;
  flipToSpread(pendingSpreadIndex - 1);
});

pageRightSlot.addEventListener('click', () => {
  if (zoom > 1) return;
  flipToSpread(pendingSpreadIndex + 1);
});

prevBtn.addEventListener('click', () => flipToSpread(pendingSpreadIndex - 1));
nextBtn.addEventListener('click', () => flipToSpread(pendingSpreadIndex + 1));

scrubber.addEventListener('input', (e) => {
  flipToSpread(Number(e.target.value));
});

async function buildThumbnails() {
  thumbsGrid.innerHTML = '';
  for (let i = 0; i < spreads.length; i++) {
    const [l, r] = spreads[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'thumb-spread-btn' + (i === currentSpreadIndex ? ' is-current' : '');
    btn.dataset.spreadIndex = String(i);

    const preview = document.createElement('div');
    preview.className = 'thumb-spread-preview';

    for (const num of [l, r]) {
      if (!num) continue;
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = `Trang ${num}`;

      if (imagePages && imagePages[num - 1]) {
        // Use fast lightweight 260px thumbnails generated in assets/magazine/thumbs/
        img.src = imagePages[num - 1].replace('assets/magazine/', 'assets/magazine/thumbs/');
      } else {
        let dataUrl = thumbCache.get(num);
        if (!dataUrl) {
          const off = await renderPageToOffscreen(num, 0.55);
          dataUrl = off.toDataURL('image/jpeg', 0.72);
          thumbCache.set(num, dataUrl);
        }
        img.src = dataUrl;
      }
      preview.appendChild(img);
    }

    const label = document.createElement('span');
    label.className = 'thumb-spread-label';
    label.textContent = l && r ? `${l}–${r}` : String(l || r);

    btn.append(preview, label);
    btn.addEventListener('click', () => {
      thumbsOverlay.hidden = true;
      flipToSpread(i);
    });
    thumbsGrid.appendChild(btn);
  }
}

thumbsToggleBtn.addEventListener('click', () => {
  const willOpen = thumbsOverlay.hidden;
  thumbsOverlay.hidden = !willOpen;
  if (willOpen && thumbsGrid.children.length !== spreads.length) {
    buildThumbnails();
  }
});

thumbsCloseBtn.addEventListener('click', () => {
  thumbsOverlay.hidden = true;
});

// Keyboard support for Magazine Reader: Escape closes Thumbnail Grid; ArrowLeft/Right flip pages when scrolled down
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !thumbsOverlay.hidden) {
    thumbsOverlay.hidden = true;
    return;
  }

  if (window.scrollY > window.innerHeight * 0.45 && thumbsOverlay.hidden) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      flipToSpread(pendingSpreadIndex + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      flipToSpread(pendingSpreadIndex - 1);
    }
  }
});

fullscreenBtn.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    readerEl.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

/* ==========================================================================
   Load Real PDF (from ./assets/magazine.pdf OR local file picker / drag-drop)
   ========================================================================== */

async function loadPdfSource(source, label = 'Đang tải PDF…') {
  loaderTextEl.textContent = label;
  loaderEl.classList.remove('is-hidden');

  try {
    const lib = await ensurePdfJs();
    const loadingTask = lib.getDocument(source);
    const loadedDoc = await loadingTask.promise;

    pdfDoc = loadedDoc;
    imagePages = null;
    totalPages = pdfDoc.numPages;
    pageCache.clear();
    thumbCache.clear();
    thumbsGrid.innerHTML = '';

    // Detect page aspect ratio from Page 1
    const firstPage = await pdfDoc.getPage(1);
    const vp = firstPage.getViewport({ scale: 1 });
    setPageAspect(vp.width / vp.height);

    spreads = buildSpreads(totalPages);
    setZoomPercent(100);
    await renderSpread(0);
  } finally {
    loaderEl.classList.add('is-hidden');
  }
}

pdfFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  await loadPdfSource({ data: buf }, `Đang mở ${file.name}…`);
});

// Drag & Drop PDF directly onto the Issuu reader
readerEl.addEventListener('dragover', (e) => {
  e.preventDefault();
});

readerEl.addEventListener('drop', async (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file && file.type === 'application/pdf') {
    const buf = await file.arrayBuffer();
    await loadPdfSource({ data: buf }, `Đang mở ${file.name}…`);
  }
});

/* ==========================================================================
   Deep-Link Helper: Scroll to Flipbook & Open Any Page Number (e.g. Page 28)
   ========================================================================== */

async function openMagazinePage(pageNumber) {
  const targetPage = Math.max(1, Math.min(totalPages, Number(pageNumber) || 1));
  const spreadIdx = spreads.findIndex(([l, r]) => l === targetPage || r === targetPage);

  // Scroll to the start of #magazineSection so the eyebrow, heading, and full flipbook are cleanly visible
  const section = document.getElementById('magazineSection') || document.getElementById('issuuReader');
  if (section) {
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  if (spreadIdx >= 0) {
    thumbsOverlay.hidden = true;
    setZoomPercent(100);
    setTimeout(() => {
      flipToSpread(spreadIdx);
    }, 280);
  }
}

window.openMagazinePage = openMagazinePage;

document.querySelectorAll('[data-open-page]').forEach((btn) => {
  btn.addEventListener('click', () => {
    openMagazinePage(btn.dataset.openPage);
  });
});

/* ==========================================================================
   Initialize Reader
   ========================================================================== */

async function initFlipbook() {
  // 1. Prefer pre-rendered Issuu-style magazine pages (./assets/magazine/manifest.json)
  try {
    const res = await fetch(DEFAULT_MANIFEST_URL);
    if (res.ok) {
      const manifest = await res.json();
      if (Array.isArray(manifest.pages) && manifest.pages.length > 0) {
        imagePages = manifest.pages;
        pdfDoc = null;
        totalPages = imagePages.length;
        setPageAspect(manifest.aspectRatio || 0.778);
        spreads = buildSpreads(totalPages);
        await renderSpread(0);
        return;
      }
    }
  } catch {}

  // 2. Fallback to ./assets/magazine.pdf if present
  try {
    const headRes = await fetch(DEFAULT_PDF_URL, { method: 'HEAD' });
    if (headRes.ok) {
      await loadPdfSource(DEFAULT_PDF_URL, 'Đang tải Ấn phẩm PDF…');
      return;
    }
  } catch {}

  // 3. Built-in 8-page Robb Report sample
  pdfDoc = null;
  imagePages = null;
  totalPages = 8;
  setPageAspect(0.75);
  spreads = buildSpreads(totalPages);
  await renderSpread(0);
}

initFlipbook();
