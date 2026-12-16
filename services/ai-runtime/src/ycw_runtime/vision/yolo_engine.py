from __future__ import annotations

import ast
import base64
import gc
import io
import json
import math
import os
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

try:
    import numpy as np  # type: ignore
except Exception:  # pragma: no cover - optional runtime dependency
    np = None  # type: ignore

try:
    import onnxruntime as ort  # type: ignore
except Exception:  # pragma: no cover - optional runtime dependency
    ort = None  # type: ignore

try:
    from PIL import Image  # type: ignore
except Exception:  # pragma: no cover
    Image = None  # type: ignore

try:
    import psutil  # type: ignore
except Exception:  # pragma: no cover
    psutil = None  # type: ignore


COCO_CLASSES: tuple[str, ...] = (
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck",
    "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra",
    "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove",
    "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
    "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse",
    "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors", "teddy bear",
    "hair drier", "toothbrush",
)

POSE_KEYPOINT_NAMES: tuple[str, ...] = (
    "nose", "left_eye", "right_eye", "left_ear", "right_ear",
    "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_hip", "right_hip",
    "left_knee", "right_knee", "left_ankle", "right_ankle",
)


class VisionEngineError(Exception):
    def __init__(self, code: str, message: str, http_status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.http_status = http_status


def _process_rss_mb() -> float:
    if psutil is None:
        return 0.0
    try:
        return round(psutil.Process(os.getpid()).memory_info().rss / (1024.0 * 1024.0), 2)
    except Exception:
        return 0.0


def _sigmoid(x: np.ndarray) -> np.ndarray:
    x_clipped = np.clip(x, -40.0, 40.0)
    return 1.0 / (1.0 + np.exp(-x_clipped))


def _nms_xyxy(boxes: np.ndarray, scores: np.ndarray, iou_threshold: float, max_det: int) -> list[int]:
    if boxes.shape[0] == 0:
        return []
    x1 = boxes[:, 0]
    y1 = boxes[:, 1]
    x2 = boxes[:, 2]
    y2 = boxes[:, 3]
    areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)
    order = scores.argsort()[::-1]

    keep: list[int] = []
    while order.size > 0 and len(keep) < max_det:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(x1[i], x1[rest])
        yy1 = np.maximum(y1[i], y1[rest])
        xx2 = np.minimum(x2[i], x2[rest])
        yy2 = np.minimum(y2[i], y2[rest])
        w = np.maximum(0.0, xx2 - xx1)
        h = np.maximum(0.0, yy2 - yy1)
        inter = w * h
        union = areas[i] + areas[rest] - inter + 1e-6
        iou = inter / union
        order = rest[iou <= iou_threshold]
    return keep


def _extract_compact_polygon(
    mask_crop: np.ndarray,
    box_x1: float,
    box_y1: float,
    box_x2: float,
    box_y2: float,
    max_points: int = 36,
) -> list[list[float]]:
    """
    Converts a binary 2D instance mask crop into a compact normalized [0..1] boundary polygon
    via radial boundary sampling from the mask centroid (zero OpenCV dependency, bounded JSON).
    """
    ys, xs = np.nonzero(mask_crop)
    if ys.size < 4:
        return [
            [round(box_x1, 4), round(box_y1, 4)],
            [round(box_x2, 4), round(box_y1, 4)],
            [round(box_x2, 4), round(box_y2, 4)],
            [round(box_x1, 4), round(box_y2, 4)],
        ]

    mh, mw = mask_crop.shape
    cx = float(xs.mean())
    cy = float(ys.mean())

    # Keep only boundary pixels (at least one 4-neighbor is False or image edge)
    padded = np.pad(mask_crop, 1, mode="constant", constant_values=False)
    interior = (
        padded[1:-1, 1:-1]
        & padded[:-2, 1:-1]
        & padded[2:, 1:-1]
        & padded[1:-1, :-2]
        & padded[1:-1, 2:]
    )
    edge_y, edge_x = np.nonzero(mask_crop & (~interior))
    if edge_y.size < 3:
        edge_y, edge_x = ys, xs

    angles = np.arctan2(edge_y - cy, edge_x - cx)
    dists = (edge_y - cy) ** 2 + (edge_x - cx) ** 2
    bins = np.linspace(-math.pi, math.pi, max_points + 1)
    bw = box_x2 - box_x1
    bh = box_y2 - box_y1

    pts: list[list[float]] = []
    for idx in range(max_points):
        sel = (angles >= bins[idx]) & (angles < bins[idx + 1])
        if not np.any(sel):
            continue
        sub_idx = int(np.argmax(dists[sel]))
        px = float(edge_x[sel][sub_idx])
        py = float(edge_y[sel][sub_idx])
        nx = max(0.0, min(1.0, box_x1 + (px + 0.5) / max(1, mw) * bw))
        ny = max(0.0, min(1.0, box_y1 + (py + 0.5) / max(1, mh) * bh))
        pts.append([round(nx, 4), round(ny, 4)])

    if len(pts) < 3:
        return [
            [round(box_x1, 4), round(box_y1, 4)],
            [round(box_x2, 4), round(box_y1, 4)],
            [round(box_x2, 4), round(box_y2, 4)],
            [round(box_x1, 4), round(box_y2, 4)],
        ]
    return pts


@dataclass
class _LoadedModelState:
    model_id: str
    task: str
    model_path: str
    session: Any
    input_name: str
    input_height: int | None
    input_width: int | None
    output_names: list[str]
    class_names: dict[int, str]
    execution_provider: str
    baseline_rss_mb: float
    loaded_rss_mb: float
    last_used_monotonic: float


class VisionEngine:
    """
    Single-active-model ONNX Runtime engine for YOLO Detection, Segmentation, and Pose Estimation.
    Enforces strict RAM optimization:
    - At most 1 InferenceSession resident in memory.
    - `enable_cpu_mem_arena=False` to return unused allocations immediately.
    - Reusable letterbox input tensor buffer to avoid per-frame allocations.
    - Explicit `unload_model()` + `gc.collect()` and idle TTL auto-unload.
    """

    def __init__(self, idle_ttl_sec: float = 120.0) -> None:
        self._lock = threading.Lock()
        self._state: _LoadedModelState | None = None
        self._tensor_buffer: np.ndarray | None = None
        self._idle_ttl_sec = idle_ttl_sec

    def _require_deps(self) -> None:
        if np is None:
            raise VisionEngineError(
                "vision_runtime_unavailable",
                "numpy is not installed in Python AI runtime",
                503,
            )
        if ort is None:
            raise VisionEngineError(
                "vision_runtime_unavailable",
                "onnxruntime is not installed in Python AI runtime",
                503,
            )
        if Image is None:
            raise VisionEngineError(
                "vision_runtime_unavailable",
                "Pillow is not installed in Python AI runtime",
                503,
            )

    def _resolve_providers(self, requested: str) -> list[str]:
        assert ort is not None
        avail = set(ort.get_available_providers())
        if requested == "cpu":
            return ["CPUExecutionProvider"]
        if requested == "cuda":
            return ["CUDAExecutionProvider", "CPUExecutionProvider"] if "CUDAExecutionProvider" in avail else ["CPUExecutionProvider"]
        if requested == "dml":
            return ["DmlExecutionProvider", "CPUExecutionProvider"] if "DmlExecutionProvider" in avail else ["CPUExecutionProvider"]
        ordered = []
        for cand in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"):
            if cand in avail:
                ordered.append(cand)
        return ordered or ["CPUExecutionProvider"]

    def _parse_class_names(self, session: Any) -> dict[int, str]:
        try:
            meta = session.get_modelmeta()
            raw_names = (meta.custom_metadata_map or {}).get("names")
            if raw_names:
                parsed: Any
                try:
                    parsed = json.loads(raw_names)
                except Exception:
                    parsed = ast.literal_eval(raw_names)
                if isinstance(parsed, dict):
                    return {int(k): str(v) for k, v in parsed.items()}
                if isinstance(parsed, (list, tuple)):
                    return {idx: str(v) for idx, v in enumerate(parsed)}
        except Exception:
            pass
        return {idx: name for idx, name in enumerate(COCO_CLASSES)}

    def _get_reusable_buffer(self, size: int) -> np.ndarray:
        if (
            self._tensor_buffer is None
            or self._tensor_buffer.shape != (1, 3, size, size)
        ):
            self._tensor_buffer = np.empty((1, 3, size, size), dtype=np.float32)
        return self._tensor_buffer

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            rss = _process_rss_mb()
            if self._state is None:
                return {
                    "loaded": False,
                    "modelId": None,
                    "task": None,
                    "executionProvider": None,
                    "rssMb": rss,
                    "modelRamMb": 0.0,
                }
            return {
                "loaded": True,
                "modelId": self._state.model_id,
                "task": self._state.task,
                "executionProvider": self._state.execution_provider,
                "rssMb": rss,
                "modelRamMb": round(max(0.0, rss - self._state.baseline_rss_mb), 2),
            }

    def unload_model(self) -> dict[str, Any]:
        with self._lock:
            rss_before = _process_rss_mb()
            prev_id = self._state.model_id if self._state else None
            if self._state is not None:
                self._state.session = None
                self._state = None
            self._tensor_buffer = None
            gc.collect()
            rss_after = _process_rss_mb()
            return {
                "unloaded": prev_id is not None,
                "previousModelId": prev_id,
                "rssMb": rss_after,
                "reclaimedMb": round(max(0.0, rss_before - rss_after), 2),
            }

    def maybe_unload_idle(self) -> bool:
        with self._lock:
            if self._state is None:
                return False
            if (time.monotonic() - self._state.last_used_monotonic) < self._idle_ttl_sec:
                return False
            self._state.session = None
            self._state = None
            self._tensor_buffer = None
            gc.collect()
            return True

    def load_model(
        self,
        *,
        model_id: str,
        task: str,
        model_path: str,
        execution_provider: str = "auto",
        intra_op_threads: int | None = None,
    ) -> dict[str, Any]:
        self._require_deps()
        assert ort is not None

        resolved = Path(model_path)
        if not resolved.is_file():
            raise VisionEngineError("model_not_found", f"ONNX model file not found: {model_path}", 404)

        with self._lock:
            # Release previous model before loading new one (single-active-model residency)
            if self._state is not None:
                if (
                    self._state.model_id == model_id
                    and self._state.model_path == str(resolved)
                    and self._state.task == task
                ):
                    self._state.last_used_monotonic = time.monotonic()
                    rss = _process_rss_mb()
                    return {
                        "loaded": True,
                        "modelId": self._state.model_id,
                        "task": self._state.task,
                        "executionProvider": self._state.execution_provider,
                        "rssMb": rss,
                        "modelRamMb": round(max(0.0, rss - self._state.baseline_rss_mb), 2),
                        "loadTimeMs": 0.0,
                    }
                self._state.session = None
                self._state = None
                self._tensor_buffer = None
                gc.collect()

            baseline_rss = _process_rss_mb()
            t0 = time.perf_counter()

            opts = ort.SessionOptions()
            opts.enable_mem_pattern = True
            opts.enable_cpu_mem_arena = False
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            threads = intra_op_threads or min(4, max(1, os.cpu_count() or 2))
            opts.intra_op_num_threads = threads
            opts.inter_op_num_threads = 1

            providers = self._resolve_providers(execution_provider)
            try:
                session = ort.InferenceSession(str(resolved), sess_options=opts, providers=providers)
            except Exception as exc:
                raise VisionEngineError(
                    "model_load_failed",
                    f"Failed to load ONNX model: {exc}",
                    422,
                ) from exc

            load_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            inputs = session.get_inputs()
            outputs = session.get_outputs()
            if not inputs or not outputs:
                raise VisionEngineError("invalid_onnx_graph", "ONNX model has missing input/output tensors", 422)

            in0 = inputs[0]
            in_shape = list(in0.shape)
            in_h = in_shape[2] if len(in_shape) >= 4 and isinstance(in_shape[2], int) else None
            in_w = in_shape[3] if len(in_shape) >= 4 and isinstance(in_shape[3], int) else None

            active_providers = session.get_providers()
            active_provider = active_providers[0] if active_providers else "CPUExecutionProvider"
            loaded_rss = _process_rss_mb()

            self._state = _LoadedModelState(
                model_id=model_id,
                task=task,
                model_path=str(resolved),
                session=session,
                input_name=in0.name,
                input_height=in_h,
                input_width=in_w,
                output_names=[o.name for o in outputs],
                class_names=self._parse_class_names(session),
                execution_provider=active_provider,
                baseline_rss_mb=baseline_rss,
                loaded_rss_mb=loaded_rss,
                last_used_monotonic=time.monotonic(),
            )

            return {
                "loaded": True,
                "modelId": model_id,
                "task": task,
                "executionProvider": active_provider,
                "rssMb": loaded_rss,
                "modelRamMb": round(max(0.0, loaded_rss - baseline_rss), 2),
                "loadTimeMs": load_ms,
                "inputShape": in_shape,
                "outputShapes": [list(o.shape) for o in outputs],
            }

    def infer_frame(
        self,
        *,
        model_id: str,
        task: str,
        image_base64: str,
        model_path: str | None = None,
        input_size: int = 640,
        confidence_threshold: float = 0.35,
        iou_threshold: float = 0.45,
        max_detections: int = 50,
        keypoint_threshold: float = 0.3,
        class_filter: list[str] | None = None,
        execution_provider: str = "auto",
    ) -> dict[str, Any]:
        self._require_deps()
        assert Image is not None

        if self._state is None or self._state.model_id != model_id:
            if not model_path:
                raise VisionEngineError(
                    "vision_model_not_loaded",
                    f"Vision model '{model_id}' is not loaded in memory",
                    409,
                )
            self.load_model(
                model_id=model_id,
                task=task,
                model_path=model_path,
                execution_provider=execution_provider,
            )

        with self._lock:
            state = self._state
            assert state is not None
            state.last_used_monotonic = time.monotonic()

            t_pre_start = time.perf_counter()
            payload_b64 = image_base64.split(",", 1)[1] if "," in image_base64 else image_base64
            try:
                raw_bytes = base64.b64decode(payload_b64, validate=False)
            except Exception as exc:
                raise VisionEngineError("invalid_frame_payload", f"Malformed base64 image frame: {exc}", 400) from exc

            try:
                with Image.open(io.BytesIO(raw_bytes)) as img:
                    rgb = img.convert("RGB")
                    orig_w, orig_h = rgb.size
                    if orig_w <= 0 or orig_h <= 0:
                        raise VisionEngineError("invalid_frame_dimensions", "Image frame has zero dimension", 400)

                    # Respect static model input dimensions if exported fixed (e.g. 640x640)
                    target_size = input_size
                    if state.input_height and state.input_width and state.input_height == state.input_width:
                        target_size = state.input_height

                    scale = min(target_size / orig_w, target_size / orig_h)
                    new_w = max(1, int(round(orig_w * scale)))
                    new_h = max(1, int(round(orig_h * scale)))
                    pad_x = (target_size - new_w) // 2
                    pad_y = (target_size - new_h) // 2

                    resized = rgb.resize((new_w, new_h), Image.Resampling.BILINEAR)
                    canvas = Image.new("RGB", (target_size, target_size), (114, 114, 114))
                    canvas.paste(resized, (pad_x, pad_y))
                    arr = np.asarray(canvas, dtype=np.float32) / 255.0
            except VisionEngineError:
                raise
            except Exception as exc:
                raise VisionEngineError("invalid_image_frame", f"Failed to decode image frame: {exc}", 400) from exc

            tensor = self._get_reusable_buffer(target_size)
            np.copyto(tensor[0], arr.transpose(2, 0, 1))
            t_pre_end = time.perf_counter()

            t_inf_start = time.perf_counter()
            try:
                outputs = state.session.run(state.output_names, {state.input_name: tensor})
            except Exception as exc:
                raise VisionEngineError("vision_inference_failed", f"ONNX inference error: {exc}", 500) from exc
            t_inf_end = time.perf_counter()

            t_post_start = time.perf_counter()
            detections = self._postprocess(
                outputs=outputs,
                task=task,
                class_names=state.class_names,
                orig_w=orig_w,
                orig_h=orig_h,
                target_size=target_size,
                scale=scale,
                pad_x=pad_x,
                pad_y=pad_y,
                conf_thresh=confidence_threshold,
                iou_thresh=iou_threshold,
                max_det=max_detections,
                kp_thresh=keypoint_threshold,
                class_filter={c.strip().lower() for c in (class_filter or []) if c.strip()},
            )
            t_post_end = time.perf_counter()

            pre_ms = round((t_pre_end - t_pre_start) * 1000.0, 2)
            inf_ms = round((t_inf_end - t_inf_start) * 1000.0, 2)
            post_ms = round((t_post_end - t_post_start) * 1000.0, 2)
            total_ms = round(pre_ms + inf_ms + post_ms, 2)
            rss = _process_rss_mb()

            return {
                "modelId": model_id,
                "task": task,
                "frameWidth": orig_w,
                "frameHeight": orig_h,
                "detections": detections,
                "timings": {
                    "preprocessMs": pre_ms,
                    "inferenceMs": inf_ms,
                    "postprocessMs": post_ms,
                    "totalMs": total_ms,
                },
                "rssMb": rss,
                "modelRamMb": round(max(0.0, rss - state.baseline_rss_mb), 2),
                "executionProvider": state.execution_provider,
            }

    def _normalize_pred_matrix(self, raw_out: np.ndarray) -> np.ndarray:
        arr = np.squeeze(raw_out, axis=0) if raw_out.ndim == 3 else raw_out
        if arr.ndim != 2:
            return np.empty((0, 0), dtype=np.float32)
        # Standard YOLOv8/YOLO11 export is [features, num_anchors] where num_anchors >> features
        if arr.shape[0] < arr.shape[1]:
            arr = arr.T
        return arr.astype(np.float32, copy=False)

    def _postprocess(
        self,
        *,
        outputs: list[np.ndarray],
        task: str,
        class_names: dict[int, str],
        orig_w: int,
        orig_h: int,
        target_size: int,
        scale: float,
        pad_x: int,
        pad_y: int,
        conf_thresh: float,
        iou_thresh: float,
        max_det: int,
        kp_thresh: float,
        class_filter: set[str],
    ) -> list[dict[str, Any]]:
        if not outputs:
            return []

        preds = self._normalize_pred_matrix(outputs[0])
        if preds.shape[0] == 0 or preds.shape[1] < 5:
            return []

        num_features = preds.shape[1]
        protos: np.ndarray | None = None
        mask_dim = 0
        num_keypoints = 0

        if task == "segmentation" and len(outputs) >= 2:
            proto_raw = outputs[1]
            if proto_raw.ndim == 4:
                protos = proto_raw[0]
                mask_dim = int(protos.shape[0])
        elif task == "pose":
            num_keypoints = 17

        kp_cols = num_keypoints * 3
        num_classes = max(1, num_features - 4 - mask_dim - kp_cols)

        boxes_cxcywh = preds[:, :4].copy()
        # Handle normalized [0..1] box outputs if exported normalized
        if float(np.max(boxes_cxcywh)) <= 1.5:
            boxes_cxcywh *= float(target_size)

        class_scores = preds[:, 4 : 4 + num_classes]
        if float(np.max(class_scores)) > 1.0 or float(np.min(class_scores)) < 0.0:
            class_scores = _sigmoid(class_scores)

        best_class_ids = np.argmax(class_scores, axis=1)
        best_scores = class_scores[np.arange(preds.shape[0]), best_class_ids]

        mask = best_scores >= conf_thresh
        if not np.any(mask):
            return []

        filtered_preds = preds[mask]
        filtered_boxes = boxes_cxcywh[mask]
        filtered_scores = best_scores[mask]
        filtered_classes = best_class_ids[mask]

        # cx, cy, w, h -> x1, y1, x2, y2 in target_size space
        xyxy = np.empty_like(filtered_boxes)
        half_w = filtered_boxes[:, 2] * 0.5
        half_h = filtered_boxes[:, 3] * 0.5
        xyxy[:, 0] = filtered_boxes[:, 0] - half_w
        xyxy[:, 1] = filtered_boxes[:, 1] - half_h
        xyxy[:, 2] = filtered_boxes[:, 0] + half_w
        xyxy[:, 3] = filtered_boxes[:, 1] + half_h

        keep_indices = _nms_xyxy(xyxy, filtered_scores, iou_thresh, max_det)
        if not keep_indices:
            return []

        results: list[dict[str, Any]] = []
        # Compute segmentation masks ONLY for surviving post-NMS detections
        seg_masks: np.ndarray | None = None
        if task == "segmentation" and protos is not None and mask_dim > 0:
            coeffs = filtered_preds[keep_indices, 4 + num_classes : 4 + num_classes + mask_dim]
            mh, mw = protos.shape[1], protos.shape[2]
            raw_masks = coeffs @ protos.reshape(mask_dim, -1)
            seg_masks = _sigmoid(raw_masks).reshape(len(keep_indices), mh, mw)

        for out_idx, idx in enumerate(keep_indices):
            cls_id = int(filtered_classes[idx])
            label = "person" if task == "pose" and num_classes == 1 else class_names.get(cls_id, f"class_{cls_id}")
            if class_filter and label.lower() not in class_filter:
                continue

            bx1, by1, bx2, by2 = xyxy[idx]
            # Un-letterbox back to original image normalized [0..1]
            nx1 = max(0.0, min(1.0, ((float(bx1) - pad_x) / scale) / orig_w))
            ny1 = max(0.0, min(1.0, ((float(by1) - pad_y) / scale) / orig_h))
            nx2 = max(0.0, min(1.0, ((float(bx2) - pad_x) / scale) / orig_w))
            ny2 = max(0.0, min(1.0, ((float(by2) - pad_y) / scale) / orig_h))
            if nx2 <= nx1 or ny2 <= ny1:
                continue

            item: dict[str, Any] = {
                "classId": cls_id,
                "label": label,
                "confidence": round(float(filtered_scores[idx]), 4),
                "bbox": {
                    "x1": round(nx1, 4),
                    "y1": round(ny1, 4),
                    "x2": round(nx2, 4),
                    "y2": round(ny2, 4),
                },
            }

            if seg_masks is not None:
                m = seg_masks[out_idx]
                mh, mw = m.shape
                sx1 = max(0, min(mw - 1, int(math.floor(float(bx1) / target_size * mw))))
                sy1 = max(0, min(mh - 1, int(math.floor(float(by1) / target_size * mh))))
                sx2 = max(sx1 + 1, min(mw, int(math.ceil(float(bx2) / target_size * mw))))
                sy2 = max(sy1 + 1, min(mh, int(math.ceil(float(by2) / target_size * mh))))
                crop = m[sy1:sy2, sx1:sx2] >= 0.5
                item["polygon"] = _extract_compact_polygon(crop, nx1, ny1, nx2, ny2)

            if task == "pose" and kp_cols > 0 and filtered_preds.shape[1] >= 4 + num_classes + kp_cols:
                kp_raw = filtered_preds[idx, 4 + num_classes : 4 + num_classes + kp_cols].reshape(num_keypoints, 3)
                kps: list[dict[str, Any]] = []
                for k_idx in range(num_keypoints):
                    kx, ky, kc = float(kp_raw[k_idx, 0]), float(kp_raw[k_idx, 1]), float(kp_raw[k_idx, 2])
                    if kx <= 1.5 and ky <= 1.5 and target_size > 10:
                        kx *= target_size
                        ky *= target_size
                    if kc < 0.0 or kc > 1.0:
                        kc = float(_sigmoid(np.array([kc], dtype=np.float32))[0])
                    knx = max(0.0, min(1.0, ((kx - pad_x) / scale) / orig_w))
                    kny = max(0.0, min(1.0, ((ky - pad_y) / scale) / orig_h))
                    if kc >= kp_thresh:
                        kps.append({
                            "index": k_idx,
                            "name": POSE_KEYPOINT_NAMES[k_idx],
                            "x": round(knx, 4),
                            "y": round(kny, 4),
                            "confidence": round(kc, 4),
                        })
                item["keypoints"] = kps

            results.append(item)
        return results
