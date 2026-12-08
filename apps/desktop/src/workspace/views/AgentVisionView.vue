<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  VisionDetectionItem,
  VisionModelCatalogItem,
  VisionModelParameters,
  VisionTaskType,
} from "@vrm/platform-contracts";
import {
  COCO_POSE_SKELETON_EDGES,
  DEFAULT_VISION_MODEL_PARAMETERS,
  sanitizeVisionModelParameters,
} from "@vrm/shared";
import AppIcon from "../../components/AppIcon.vue";
import VisionEvaluationDashboard from "../components/VisionEvaluationDashboard.vue";

const store = useAppStore();

const TASK_COLORS = [
  "#38bdf8",
  "#10b981",
  "#f59e0b",
  "#f472b6",
  "#818cf8",
  "#2dd4bf",
];

const taskFilter = ref<"all" | VisionTaskType>("all");
const selectedModelId = ref<string>(
  store.state.visionActiveModelId ||
    store.state.visionModels[0]?.id ||
    "yolo11n-detect",
);

const paramDraft = reactive<VisionModelParameters>({
  ...DEFAULT_VISION_MODEL_PARAMETERS,
});
const classFilterInput = ref("");
const paramNotice = ref<string | null>(null);
const savingParams = ref(false);

// Custom ONNX import modal state
const showImportForm = ref(false);
const importPath = ref("");
const importName = ref("");
const importTask = ref<VisionTaskType>("detection");
const importingModel = ref(false);

// Live Camera & Single-Flight Loop State (0 MB idle when stopped/unmounted)
const videoEl = ref<HTMLVideoElement | null>(null);
const overlayCanvas = ref<HTMLCanvasElement | null>(null);
const testImageInputEl = ref<HTMLInputElement | null>(null);
const devices = ref<MediaDeviceInfo[]>([]);
const selectedDeviceId = ref<string>("");
const cameraActive = ref(false);
const inferencePaused = ref(false);
const mirrorPreview = ref(false);
const cameraError = ref<string | null>(null);
const testImagePreviewUrl = ref<string | null>(null);
const inferInFlight = ref(false);
const lastDetections = ref<VisionDetectionItem[]>([]);

let mediaStream: MediaStream | null = null;
let captureCanvas: HTMLCanvasElement | null = null;
let captureCtx: CanvasRenderingContext2D | null = null;
let loopTimer: ReturnType<typeof setTimeout> | null = null;

const filteredModels = computed<VisionModelCatalogItem[]>(() => {
  const list = store.state.visionModels;
  if (taskFilter.value === "all") return list;
  return list.filter((m) => m.task === taskFilter.value);
});

const selectedModel = computed<VisionModelCatalogItem | null>(
  () =>
    store.state.visionModels.find((m) => m.id === selectedModelId.value) ||
    store.state.visionModels[0] ||
    null,
);

const loadedModel = computed<VisionModelCatalogItem | null>(
  () =>
    store.state.visionModels.find(
      (m) => m.id === store.state.visionLoadedModelId,
    ) || null,
);

function syncDraftFromModel(model: VisionModelCatalogItem | null) {
  if (!model) return;
  const p = model.activeParameters || model.defaultParameters;
  Object.assign(paramDraft, {
    ...p,
    classFilter: [...p.classFilter],
  });
  classFilterInput.value = p.classFilter.join(", ");
}

watch(
  selectedModel,
  (next, prev) => {
    if (next && next.id !== prev?.id) {
      syncDraftFromModel(next);
    }
  },
  { immediate: true },
);

async function refreshCameraDevices() {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.enumerateDevices
  ) {
    return;
  }
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const cams = all.filter((d) => d.kind === "videoinput");
    devices.value = cams;
    if (cams.length > 0 && !selectedDeviceId.value) {
      selectedDeviceId.value = cams[0]!.deviceId;
    }
  } catch {
    // Ignore enumerate errors before permission grant
  }
}

function clearOverlay() {
  const canvas = overlayCanvas.value;
  if (!canvas) return;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  } catch {
    // Headless DOM environments without 2D canvas support
  }
}

function drawDetections(
  detections: VisionDetectionItem[],
  params: VisionModelParameters,
) {
  const canvas = overlayCanvas.value;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (detections.length === 0) return;

  for (let i = 0; i < detections.length; i++) {
    const det = detections[i]!;
    const color = TASK_COLORS[det.classId % TASK_COLORS.length]!;
    const x1 = (mirrorPreview.value ? 1 - det.bbox.x2 : det.bbox.x1) * w;
    const x2 = (mirrorPreview.value ? 1 - det.bbox.x1 : det.bbox.x2) * w;
    const y1 = det.bbox.y1 * h;
    const y2 = det.bbox.y2 * h;
    const bw = Math.max(2, x2 - x1);
    const bh = Math.max(2, y2 - y1);

    // 1. Segmentation polygon mask
    if (det.polygon && det.polygon.length >= 3) {
      ctx.save();
      ctx.beginPath();
      det.polygon.forEach(([px, py], idx) => {
        const vx = (mirrorPreview.value ? 1 - px : px) * w;
        const vy = py * h;
        if (idx === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      });
      ctx.closePath();
      ctx.globalAlpha = params.maskAlpha;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();
    }

    // 2. Bounding box & label
    if (params.showBoxes) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x1, y1, bw, bh);
    }

    if (params.showLabels) {
      const text = `${det.label} ${Math.round(det.confidence * 100)}%`;
      ctx.font = "600 12px Inter, sans-serif";
      const tw = ctx.measureText(text).width + 10;
      const ly = Math.max(18, y1);
      ctx.fillStyle = color;
      ctx.fillRect(x1, ly - 18, tw, 18);
      ctx.fillStyle = "#09090b";
      ctx.fillText(text, x1 + 5, ly - 5);
    }

    // 3. Pose keypoints & skeleton
    if (det.keypoints && det.keypoints.length > 0) {
      const kpByIdx = new Map(det.keypoints.map((k) => [k.index, k]));
      if (params.showSkeleton) {
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        for (const [a, b] of COCO_POSE_SKELETON_EDGES) {
          const ka = kpByIdx.get(a);
          const kb = kpByIdx.get(b);
          if (!ka || !kb) continue;
          if (
            ka.confidence < params.keypointThreshold ||
            kb.confidence < params.keypointThreshold
          ) {
            continue;
          }
          const ax = (mirrorPreview.value ? 1 - ka.x : ka.x) * w;
          const ay = ka.y * h;
          const bx = (mirrorPreview.value ? 1 - kb.x : kb.x) * w;
          const by = kb.y * h;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }

      for (const kp of det.keypoints) {
        if (kp.confidence < params.keypointThreshold) continue;
        const kx = (mirrorPreview.value ? 1 - kp.x : kp.x) * w;
        const ky = kp.y * h;
        ctx.beginPath();
        ctx.arc(kx, ky, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = "#f59e0b";
        ctx.fill();
        ctx.strokeStyle = "#09090b";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
}

function getReusedCaptureCanvas(size: number): HTMLCanvasElement {
  if (!captureCanvas) {
    captureCanvas = document.createElement("canvas");
  }
  if (captureCanvas.width !== size || captureCanvas.height !== size) {
    captureCanvas.width = size;
    captureCanvas.height = size;
  }
  return captureCanvas;
}

function syncOverlayDimensions(srcW: number, srcH: number) {
  const canvas = overlayCanvas.value;
  if (!canvas || srcW <= 0 || srcH <= 0) return;
  if (canvas.width !== srcW || canvas.height !== srcH) {
    canvas.width = srcW;
    canvas.height = srcH;
  }
}

async function runFrameFromSource(
  source: HTMLVideoElement | HTMLImageElement,
  srcW: number,
  srcH: number,
) {
  const model = selectedModel.value;
  if (!model || model.status !== "ready") return;
  if (inferInFlight.value) return;

  const params = sanitizeVisionModelParameters(
    {
      ...paramDraft,
      classFilter: classFilterInput.value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    },
    model.defaultParameters,
  );

  syncOverlayDimensions(srcW, srcH);

  // Reuse single offscreen canvas resized to model inputSize to minimize memory churn
  const cap = getReusedCaptureCanvas(params.inputSize);
  captureCtx = captureCtx || cap.getContext("2d");
  if (!captureCtx) return;

  captureCtx.fillStyle = "#727272";
  captureCtx.fillRect(0, 0, params.inputSize, params.inputSize);
  const scale = Math.min(params.inputSize / srcW, params.inputSize / srcH);
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const dx = Math.floor((params.inputSize - drawW) / 2);
  const dy = Math.floor((params.inputSize - drawH) / 2);
  captureCtx.drawImage(source, dx, dy, drawW, drawH);

  const imageBase64 = cap.toDataURL("image/jpeg", 0.82);

  inferInFlight.value = true;
  try {
    const res = await store.inferVisionFrame({
      modelId: model.id,
      imageBase64,
      parameters: params,
    });
    if (!res.dropped && res.result) {
      lastDetections.value = res.result.detections;
      drawDetections(res.result.detections, params);
    }
  } catch (err: any) {
    cameraError.value = err?.message || "Inference failed";
    inferencePaused.value = true;
  } finally {
    inferInFlight.value = false;
  }
}

function scheduleNextFrameTick() {
  if (loopTimer) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
  if (!cameraActive.value) return;

  const intervalMs = Math.max(
    33,
    Math.round(1000 / Math.max(1, paramDraft.targetFps)),
  );
  loopTimer = setTimeout(async () => {
    if (!cameraActive.value) return;
    const vid = videoEl.value;
    if (
      !inferencePaused.value &&
      vid &&
      vid.readyState >= 2 &&
      vid.videoWidth > 0 &&
      selectedModel.value?.status === "ready"
    ) {
      await runFrameFromSource(vid, vid.videoWidth, vid.videoHeight);
    }
    scheduleNextFrameTick();
  }, intervalMs);
}

async function startCamera() {
  cameraError.value = null;
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    cameraError.value =
      "Camera API (navigator.mediaDevices.getUserMedia) is unavailable in this environment.";
    return;
  }
  if (testImagePreviewUrl.value) {
    URL.revokeObjectURL(testImagePreviewUrl.value);
    testImagePreviewUrl.value = null;
  }

  stopCamera();

  try {
    const videoConstraint: MediaTrackConstraints = selectedDeviceId.value
      ? {
          deviceId: { exact: selectedDeviceId.value },
          width: { ideal: 640 },
          height: { ideal: 480 },
        }
      : { width: { ideal: 640 }, height: { ideal: 480 } };

    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraint,
      audio: false,
    });

    if (videoEl.value) {
      videoEl.value.srcObject = mediaStream;
      try {
        await Promise.resolve(videoEl.value.play?.()).catch(() => {});
      } catch {
        // Ignore play() rejection in headless test DOMs
      }
    }
    cameraActive.value = true;
    inferencePaused.value = false;
    await refreshCameraDevices();

    if (
      selectedModel.value?.status === "ready" &&
      store.state.visionLoadedModelId !== selectedModel.value.id
    ) {
      await store
        .loadVisionModelRuntime(selectedModel.value.id)
        .catch(() => {});
    }
    scheduleNextFrameTick();
  } catch (err: any) {
    cameraError.value =
      err?.message ||
      "Failed to access device camera. Check OS/browser permissions.";
    stopCamera();
  }
}

function stopCamera() {
  if (loopTimer) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      try {
        track.stop();
      } catch {}
    }
    mediaStream = null;
  }
  if (videoEl.value) {
    videoEl.value.srcObject = null;
  }
  cameraActive.value = false;
  lastDetections.value = [];
  clearOverlay();
}

function triggerTestImagePicker() {
  testImageInputEl.value?.click();
}

function handleTestImageSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  stopCamera();
  if (testImagePreviewUrl.value) {
    URL.revokeObjectURL(testImagePreviewUrl.value);
  }
  const objUrl = URL.createObjectURL(file);
  testImagePreviewUrl.value = objUrl;

  const img = new Image();
  img.onload = () => {
    void runFrameFromSource(img, img.naturalWidth, img.naturalHeight);
  };
  img.src = objUrl;
  input.value = "";
}

async function handleSelectModel(model: VisionModelCatalogItem) {
  selectedModelId.value = model.id;
  syncDraftFromModel(model);
  await store
    .saveVisionModelConfig(model.id, model.activeParameters, true)
    .catch(() => {});
  if (model.status === "ready" && cameraActive.value) {
    await store.loadVisionModelRuntime(model.id).catch(() => {});
  }
}

async function handleLoadModel(model: VisionModelCatalogItem) {
  selectedModelId.value = model.id;
  await store.loadVisionModelRuntime(model.id);
}

async function handleUnloadModel() {
  stopCamera();
  await store.unloadVisionModelRuntime();
}

async function handleSaveParameters() {
  const model = selectedModel.value;
  if (!model) return;
  savingParams.value = true;
  try {
    const classFilter = classFilterInput.value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    await store.saveVisionModelConfig(model.id, {
      ...paramDraft,
      classFilter,
    });
    paramNotice.value = `Saved parameters for ${model.displayName}`;
    setTimeout(() => {
      paramNotice.value = null;
    }, 2500);
  } finally {
    savingParams.value = false;
  }
}

async function handleResetParameters() {
  const model = selectedModel.value;
  if (!model) return;
  const cfg = await store.resetVisionModelConfig(model.id);
  if (cfg?.parameters) {
    Object.assign(paramDraft, cfg.parameters);
    classFilterInput.value = cfg.parameters.classFilter.join(", ");
  } else {
    syncDraftFromModel(model);
  }
  paramNotice.value = "Reset parameters to defaults";
  setTimeout(() => {
    paramNotice.value = null;
  }, 2500);
}

async function handlePickCustomOnnx() {
  if (
    typeof window !== "undefined" &&
    window.desktopAPI?.vision?.pickOnnxModel
  ) {
    const picked = await window.desktopAPI.vision.pickOnnxModel();
    if (!picked.canceled && picked.filePath) {
      importPath.value = picked.filePath;
      importName.value = (picked.fileName || "Custom YOLO").replace(
        /\.onnx$/i,
        "",
      );
      showImportForm.value = true;
      return;
    }
  }
  showImportForm.value = !showImportForm.value;
}

async function handleSubmitImport() {
  if (!importPath.value.trim()) return;
  importingModel.value = true;
  try {
    const model = await store.importCustomVisionModel(
      importPath.value.trim(),
      importName.value.trim() || "Custom YOLO",
      importTask.value,
    );
    showImportForm.value = false;
    importPath.value = "";
    importName.value = "";
    if (model?.id) {
      selectedModelId.value = model.id;
    }
  } finally {
    importingModel.value = false;
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

onMounted(() => {
  void store.fetchVisionModels(false);
  void refreshCameraDevices();
});

onBeforeUnmount(() => {
  stopCamera();
  if (testImagePreviewUrl.value) {
    URL.revokeObjectURL(testImagePreviewUrl.value);
    testImagePreviewUrl.value = null;
  }
  // Release offscreen capture canvas references immediately for 0 MB idle DOM footprint
  captureCtx = null;
  if (captureCanvas) {
    captureCanvas.width = 0;
    captureCanvas.height = 0;
    captureCanvas = null;
  }
});
</script>

<template>
  <div id="agent-vision-view" class="vision-view">
    <!-- Top Header -->
    <header class="vision-header">
      <div class="header-left">
        <div class="header-title-row">
          <AppIcon name="vision" size="20" class="header-icon" />
          <h2 class="vision-title">Agent Vision</h2>
          <span class="scope-chip">Standalone · Not Linked to Chat</span>
        </div>
        <p class="vision-subtitle">
          Real-time YOLO Detection, Instance Segmentation &amp; Pose Estimation
          via memory-bounded ONNX Runtime
        </p>
      </div>

      <div class="header-right">
        <div class="runtime-ram-pill" id="vision-runtime-status-pill">
          <span
            :class="['status-dot', loadedModel ? 'dot-loaded' : 'dot-idle']"
          ></span>
          <span v-if="loadedModel">
            Loaded: <strong>{{ loadedModel.id }}</strong> ({{
              loadedModel.task
            }}) ·
            {{
              store.state.visionDashboard?.summary.currentRssMb?.toFixed(1) ||
              "0.0"
            }}
            MB RSS
          </span>
          <span v-else>Runtime Unloaded (0 MB Model RAM)</span>
        </div>

        <button
          v-if="loadedModel"
          id="vision-unload-ram-btn"
          type="button"
          class="btn-danger btn-sm"
          @click="handleUnloadModel"
        >
          Unload Model (Free RAM)
        </button>
      </div>
    </header>

    <div v-if="store.state.visionError" class="error-banner" role="alert">
      {{ store.state.visionError }}
    </div>

    <!-- Main Studio Grid: Left Camera Viewport + Right Model & Parameter Manager -->
    <div class="vision-studio-grid">
      <!-- Left: Camera & Inference Viewport -->
      <section class="camera-panel" aria-label="Live Camera Inference Viewport">
        <div class="camera-toolbar">
          <div class="toolbar-group">
            <label for="vision-camera-select" class="sr-only"
              >Camera Device</label
            >
            <select
              id="vision-camera-select"
              v-model="selectedDeviceId"
              class="glass-select"
              :disabled="cameraActive"
            >
              <option v-if="devices.length === 0" value="">
                Default Device Camera
              </option>
              <option
                v-for="(cam, idx) in devices"
                :key="cam.deviceId || idx"
                :value="cam.deviceId"
              >
                {{ cam.label || `Camera ${idx + 1}` }}
              </option>
            </select>

            <button
              v-if="!cameraActive"
              id="vision-start-camera-btn"
              type="button"
              class="btn-primary btn-sm"
              @click="startCamera"
            >
              <AppIcon name="camera" size="14" />
              Start Camera
            </button>
            <button
              v-else
              id="vision-stop-camera-btn"
              type="button"
              class="btn-danger btn-sm"
              @click="stopCamera"
            >
              Stop Camera
            </button>

            <button
              v-if="cameraActive"
              id="vision-pause-infer-btn"
              type="button"
              class="btn-secondary btn-sm"
              @click="inferencePaused = !inferencePaused"
            >
              {{ inferencePaused ? "Resume Inference" : "Pause Inference" }}
            </button>
          </div>

          <div class="toolbar-group">
            <label class="inline-check">
              <input v-model="mirrorPreview" type="checkbox" />
              Mirror
            </label>
            <button
              id="vision-test-image-btn"
              type="button"
              class="btn-secondary btn-sm"
              @click="triggerTestImagePicker"
            >
              Test Image
            </button>
            <input
              ref="testImageInputEl"
              type="file"
              accept="image/*"
              class="hidden-input"
              @change="handleTestImageSelected"
            />
          </div>
        </div>

        <div v-if="cameraError" class="error-banner" role="alert">
          {{ cameraError }}
        </div>

        <div class="viewport-stage">
          <video
            ref="videoEl"
            :class="['camera-video', { mirrored: mirrorPreview }]"
            playsinline
            muted
            autoplay
          ></video>
          <img
            v-if="!cameraActive && testImagePreviewUrl"
            :src="testImagePreviewUrl"
            alt="Test frame preview"
            :class="['test-image-preview', { mirrored: mirrorPreview }]"
          />
          <canvas ref="overlayCanvas" class="detection-overlay-canvas"></canvas>

          <div
            v-if="!cameraActive && !testImagePreviewUrl"
            class="viewport-placeholder"
          >
            <AppIcon name="camera" size="34" class="placeholder-icon" />
            <p class="placeholder-title">
              Camera Stream Idle (0 MB Frame Buffer)
            </p>
            <p class="placeholder-sub">
              Select a YOLO Detection, Segmentation, or Pose model on the right,
              then click
              <strong>Start Camera</strong> or load a
              <strong>Test Image</strong>.
            </p>
          </div>

          <!-- Live Frame Telemetry Strip -->
          <div class="viewport-hud">
            <span>Model: {{ selectedModel?.displayName || "None" }}</span>
            <span>Detections: {{ lastDetections.length }}</span>
            <span v-if="store.state.visionLastResult">
              Latency:
              {{ store.state.visionLastResult.timings.totalMs.toFixed(1) }} ms
            </span>
          </div>
        </div>
      </section>

      <!-- Right: Model Manager & Per-Model Parameter Controls -->
      <aside
        class="models-panel"
        aria-label="YOLO Model Manager and Parameters"
      >
        <div class="panel-header-row">
          <h3 class="panel-title">YOLO Models</h3>
          <div class="panel-header-actions">
            <button
              id="vision-import-onnx-btn"
              type="button"
              class="btn-secondary btn-xs"
              @click="handlePickCustomOnnx"
            >
              + Import .onnx
            </button>
          </div>
        </div>

        <!-- Custom ONNX Import Form -->
        <div v-if="showImportForm" class="import-box">
          <input
            v-model="importPath"
            type="text"
            class="glass-input"
            placeholder="Path to local .onnx file"
          />
          <div class="import-row">
            <input
              v-model="importName"
              type="text"
              class="glass-input"
              placeholder="Display name"
            />
            <select v-model="importTask" class="glass-select">
              <option value="detection">Detection</option>
              <option value="segmentation">Segmentation</option>
              <option value="pose">Pose</option>
            </select>
            <button
              id="vision-confirm-import-btn"
              type="button"
              class="btn-primary btn-xs"
              :disabled="importingModel"
              @click="handleSubmitImport"
            >
              {{ importingModel ? "Importing..." : "Add" }}
            </button>
          </div>
        </div>

        <!-- Task Filter Tabs -->
        <div
          class="task-filter-tabs"
          role="tablist"
          aria-label="Filter models by vision task"
        >
          <button
            v-for="t in ['all', 'detection', 'segmentation', 'pose'] as const"
            :key="t"
            :id="`vision-task-tab-${t}`"
            type="button"
            role="tab"
            :aria-selected="taskFilter === t"
            :class="['task-tab-btn', { active: taskFilter === t }]"
            @click="taskFilter = t"
          >
            {{ t === "all" ? "All" : t }}
          </button>
        </div>

        <!-- Model Cards List -->
        <div class="model-list">
          <div
            v-for="m in filteredModels"
            :key="m.id"
            :id="`vision-model-card-${m.id}`"
            :class="[
              'vision-model-card',
              {
                selected: selectedModel?.id === m.id,
                loaded: m.isLoaded,
              },
            ]"
            @click="handleSelectModel(m)"
          >
            <div class="model-card-top">
              <div>
                <div class="model-name">{{ m.displayName }}</div>
                <div class="model-meta">
                  <span class="task-badge">{{ m.task }}</span>
                  <span>{{ formatMb(m.sizeBytes) }}</span>
                  <span
                    >~{{ m.requirements.estimatedSessionRamMb }} MB RAM</span
                  >
                  <span
                    :class="[
                      'elig-badge',
                      m.eligibility.eligible ? 'elig-ok' : 'elig-no',
                    ]"
                  >
                    {{ m.eligibility.tier }}
                  </span>
                </div>
              </div>

              <div class="model-card-actions" @click.stop>
                <button
                  v-if="
                    m.status === 'not_downloaded' ||
                    m.status === 'error' ||
                    m.status === 'cancelled'
                  "
                  :id="`vision-download-${m.id}`"
                  type="button"
                  class="btn-primary btn-xs"
                  :disabled="!m.eligibility.eligible"
                  @click="store.downloadVisionModel(m.id)"
                >
                  Download
                </button>
                <button
                  v-else-if="m.status === 'downloading'"
                  :id="`vision-cancel-${m.id}`"
                  type="button"
                  class="btn-secondary btn-xs"
                  @click="store.cancelVisionDownload(m.id)"
                >
                  Cancel ({{ m.percent }}%)
                </button>
                <template v-else-if="m.status === 'ready'">
                  <button
                    v-if="!m.isLoaded"
                    :id="`vision-load-${m.id}`"
                    type="button"
                    class="btn-primary btn-xs"
                    @click="handleLoadModel(m)"
                  >
                    Load
                  </button>
                  <button
                    v-else
                    :id="`vision-unload-${m.id}`"
                    type="button"
                    class="btn-secondary btn-xs"
                    @click="handleUnloadModel"
                  >
                    Unload
                  </button>
                  <button
                    :id="`vision-delete-${m.id}`"
                    type="button"
                    class="btn-danger btn-xs"
                    @click="store.deleteVisionModel(m.id)"
                  >
                    Delete
                  </button>
                </template>
              </div>
            </div>

            <div v-if="m.status === 'downloading'" class="dl-progress-bar">
              <div
                class="dl-progress-fill"
                :style="{ width: `${m.percent}%` }"
              ></div>
            </div>
            <div v-if="m.errorMessage" class="model-err">
              {{ m.errorMessage }}
            </div>
          </div>
        </div>

        <!-- Per-Model Parameters Studio -->
        <div
          v-if="selectedModel"
          class="params-studio"
          aria-label="Per-Model Parameters"
        >
          <div class="panel-header-row">
            <h4 class="panel-title">
              Parameters: <span class="font-mono">{{ selectedModel.id }}</span>
            </h4>
            <div class="panel-header-actions">
              <button
                id="vision-reset-params-btn"
                type="button"
                class="btn-secondary btn-xs"
                @click="handleResetParameters"
              >
                Reset
              </button>
              <button
                id="vision-save-params-btn"
                type="button"
                class="btn-primary btn-xs"
                :disabled="savingParams"
                @click="handleSaveParameters"
              >
                {{ savingParams ? "Saving..." : "Save" }}
              </button>
            </div>
          </div>

          <div v-if="paramNotice" class="notice-pill">{{ paramNotice }}</div>

          <div class="params-grid">
            <label class="param-field">
              <span
                >Confidence ({{
                  paramDraft.confidenceThreshold.toFixed(2)
                }})</span
              >
              <input
                id="vision-param-conf"
                v-model.number="paramDraft.confidenceThreshold"
                type="range"
                min="0.05"
                max="0.95"
                step="0.05"
              />
            </label>

            <label class="param-field">
              <span>IoU NMS ({{ paramDraft.iouThreshold.toFixed(2) }})</span>
              <input
                id="vision-param-iou"
                v-model.number="paramDraft.iouThreshold"
                type="range"
                min="0.1"
                max="0.95"
                step="0.05"
              />
            </label>

            <label class="param-field">
              <span>Target FPS ({{ paramDraft.targetFps }})</span>
              <input
                id="vision-param-fps"
                v-model.number="paramDraft.targetFps"
                type="range"
                min="1"
                max="30"
                step="1"
              />
            </label>

            <label class="param-field">
              <span>Max Detections ({{ paramDraft.maxDetections }})</span>
              <input
                id="vision-param-maxdet"
                v-model.number="paramDraft.maxDetections"
                type="number"
                min="1"
                max="300"
                class="glass-input"
              />
            </label>

            <label class="param-field">
              <span>Input Size (RAM/Speed)</span>
              <select
                id="vision-param-inputsize"
                v-model.number="paramDraft.inputSize"
                class="glass-select"
              >
                <option :value="320">320 x 320 (Lowest RAM / Fastest)</option>
                <option :value="416">416 x 416 (Balanced)</option>
                <option :value="640">640 x 640 (High Accuracy)</option>
              </select>
            </label>

            <label class="param-field">
              <span>Execution Provider</span>
              <select
                id="vision-param-provider"
                v-model="paramDraft.executionProvider"
                class="glass-select"
              >
                <option value="auto">Auto (Best Available)</option>
                <option value="cpu">CPU (Arena Disabled)</option>
                <option value="dml">DirectML (Windows GPU)</option>
                <option value="cuda">CUDA (NVIDIA GPU)</option>
              </select>
            </label>

            <label
              v-if="selectedModel.task === 'segmentation'"
              class="param-field"
            >
              <span>Mask Opacity ({{ paramDraft.maskAlpha.toFixed(2) }})</span>
              <input
                id="vision-param-maskalpha"
                v-model.number="paramDraft.maskAlpha"
                type="range"
                min="0.1"
                max="0.9"
                step="0.05"
              />
            </label>

            <label v-if="selectedModel.task === 'pose'" class="param-field">
              <span
                >Keypoint Conf ({{
                  paramDraft.keypointThreshold.toFixed(2)
                }})</span
              >
              <input
                id="vision-param-kpconf"
                v-model.number="paramDraft.keypointThreshold"
                type="range"
                min="0.05"
                max="0.95"
                step="0.05"
              />
            </label>
          </div>

          <div class="toggles-row">
            <label class="inline-check">
              <input v-model="paramDraft.showBoxes" type="checkbox" />
              Boxes
            </label>
            <label class="inline-check">
              <input v-model="paramDraft.showLabels" type="checkbox" />
              Labels
            </label>
            <label v-if="selectedModel.task === 'pose'" class="inline-check">
              <input v-model="paramDraft.showSkeleton" type="checkbox" />
              Pose Skeleton
            </label>
          </div>

          <label class="param-field">
            <span>Class Filter (comma-separated, empty = all)</span>
            <input
              id="vision-param-classfilter"
              v-model="classFilterInput"
              type="text"
              class="glass-input"
              placeholder="e.g. person, cup, laptop"
            />
          </label>
        </div>
      </aside>
    </div>

    <!-- Real-Time Evaluation Dashboard -->
    <VisionEvaluationDashboard :live-camera-active="cameraActive" />
  </div>
</template>

<style scoped>
.vision-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 18px 22px 26px;
  overflow-y: auto;
  height: 100%;
}

.vision-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.header-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-icon {
  color: var(--accent-cyan);
}

.vision-title {
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text-primary);
}

.scope-chip {
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 0.7rem;
  font-weight: 600;
  background: var(--bg-surface);
  color: var(--text-muted);
  border: 1px solid var(--liquid-glass-border);
}

.vision-subtitle {
  font-size: 0.8rem;
  color: var(--text-muted);
  margin-top: 2px;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.runtime-ram-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 11px;
  border-radius: 9999px;
  font-size: 0.76rem;
  background: var(--bg-surface);
  color: var(--text-secondary);
  border: 1px solid var(--liquid-glass-border);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot-loaded {
  background: var(--accent-success);
}

.dot-idle {
  background: var(--text-muted);
}

.error-banner {
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  font-size: 0.8rem;
}

.vision-studio-grid {
  display: grid;
  grid-template-columns: minmax(340px, 1.45fr) minmax(300px, 1fr);
  gap: 16px;
  align-items: start;
}

@media (max-width: 980px) {
  .vision-studio-grid {
    grid-template-columns: 1fr;
  }
}

.camera-panel,
.models-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  background: var(--glass-surface);
  border-radius: var(--radius-card);
  border: 1px solid var(--liquid-glass-border);
  box-shadow: var(--glass-shadow-sm);
}

.camera-toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.toolbar-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.hidden-input {
  display: none;
}

.viewport-stage {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 10;
  background: rgba(9, 10, 14, 0.82);
  border-radius: var(--radius-md);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.camera-video,
.test-image-preview {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.mirrored {
  transform: scaleX(-1);
}

.detection-overlay-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}

.viewport-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px;
  color: #e4e4e7;
  gap: 6px;
}

.placeholder-icon {
  opacity: 0.7;
}

.placeholder-title {
  font-size: 0.92rem;
  font-weight: 600;
}

.placeholder-sub {
  font-size: 0.78rem;
  color: #a1a1aa;
  max-width: 420px;
}

.viewport-hud {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 8px;
  display: flex;
  justify-content: space-between;
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.62);
  color: #f4f4f5;
  font-size: 0.74rem;
  pointer-events: none;
}

.panel-header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.panel-header-actions {
  display: flex;
  gap: 6px;
}

.panel-title {
  font-size: 0.88rem;
  font-weight: 700;
  color: var(--text-primary);
}

.import-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
}

.import-row {
  display: flex;
  gap: 6px;
}

.task-filter-tabs {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
  padding: 3px;
  background: var(--bg-tertiary);
  border-radius: var(--radius-sm);
}

.task-tab-btn {
  padding: 5px 6px;
  border-radius: 5px;
  font-size: 0.74rem;
  font-weight: 600;
  text-transform: capitalize;
  color: var(--text-muted);
}

.task-tab-btn.active {
  background: var(--bg-selected);
  color: var(--text-primary);
}

.model-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  max-height: 250px;
  overflow-y: auto;
}

.vision-model-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
}

.vision-model-card.selected {
  border-color: var(--accent-cyan);
  background: var(--bg-selected);
}

.vision-model-card.loaded {
  box-shadow: inset 3px 0 0 var(--accent-success);
}

.model-card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.model-name {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-primary);
}

.model-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 0.71rem;
  color: var(--text-muted);
  margin-top: 2px;
}

.task-badge,
.elig-badge {
  padding: 1px 6px;
  border-radius: 4px;
  text-transform: capitalize;
  font-weight: 600;
}

.task-badge {
  background: var(--accent-muted);
  color: var(--text-primary);
}

.elig-ok {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.elig-no {
  background: var(--status-error-bg);
  color: var(--status-error-fg);
}

.model-card-actions {
  display: flex;
  gap: 5px;
  flex-shrink: 0;
}

.dl-progress-bar {
  height: 5px;
  background: var(--bg-tertiary);
  border-radius: 9999px;
  overflow: hidden;
}

.dl-progress-fill {
  height: 100%;
  background: var(--accent-cyan);
}

.model-err {
  font-size: 0.72rem;
  color: var(--alert-error-text);
}

.params-studio {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-top: 8px;
  border-top: 1px solid var(--accent-muted);
}

.notice-pill {
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 0.74rem;
  background: var(--alert-success-bg);
  color: var(--alert-success-text);
}

.params-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.param-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.74rem;
  color: var(--text-secondary);
}

.toggles-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.inline-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.76rem;
  color: var(--text-primary);
  cursor: pointer;
}

.glass-input,
.glass-select {
  padding: 5px 8px;
  background: var(--glass-input);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.78rem;
}

.btn-primary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.btn-secondary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.btn-danger {
  background: var(--btn-danger-bg);
  border: 1px solid var(--btn-danger-border);
  color: var(--btn-danger-fg);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.btn-sm {
  padding: 5px 11px;
  font-size: 0.78rem;
}

.btn-xs {
  padding: 3px 8px;
  font-size: 0.72rem;
}

.font-mono {
  font-family: var(--font-family-mono);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
}
</style>
