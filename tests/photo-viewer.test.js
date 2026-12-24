const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(
  path.join(root, "core", "photo-viewer.js"),
  "utf8",
);

test("photo viewer is loaded before app startup and precached", () => {
  const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const serviceWorkerSource = fs.readFileSync(
    path.join(root, "sw.js"),
    "utf8",
  );
  const viewerLoad = indexSource.indexOf('"core/photo-viewer.js"');
  const appLoad = indexSource.indexOf('"app.js"', viewerLoad);

  assert.ok(viewerLoad >= 0);
  assert.ok(appLoad > viewerLoad);
  assert.match(
    serviceWorkerSource,
    /"\.\/core\/photo-viewer\.js\?v=\d{8}\.\d{2}"/,
  );
});

test("photo viewer keeps its window API and attaches one viewer per key", () => {
  const listeners = [];
  const makeClassList = () => ({ add() {} });
  const viewport = {
    id: "photo-viewport",
    classList: makeClassList(),
    getBoundingClientRect: () => ({ width: 200, height: 100 }),
    addEventListener: (name, handler) => listeners.push({ name, handler }),
    setPointerCapture() {},
    releasePointerCapture() {},
  };
  const img = {
    naturalWidth: 400,
    naturalHeight: 200,
    src: "data:image/png;base64,test",
    style: { display: "block" },
    classList: makeClassList(),
    addEventListener: (name, handler) => listeners.push({ name, handler }),
  };
  const window = {};
  const context = vm.createContext({
    window,
    document: {},
    requestAnimationFrame: (callback) => callback(),
  });

  vm.runInContext(source, context);

  assert.equal(typeof window.openPhotoLightbox, "function");
  assert.equal(typeof window.closePhotoLightbox, "function");
  assert.equal(typeof context.initPhotoViewers, "function");

  const viewer = context.attachPhotoViewer(viewport, img, {
    key: "detail",
    isActive: () => true,
  });
  const duplicate = context.attachPhotoViewer(viewport, img, {
    key: "detail",
    isActive: () => true,
  });

  assert.equal(duplicate, viewer);
  assert.equal(listeners.length, 6);
  assert.equal(window._resetPhotoPan, viewer.reset);

  viewer.reset();
  assert.equal(img.style.position, "absolute");
  assert.match(img.style.transform, /scale\(0\.5\)$/);
});
