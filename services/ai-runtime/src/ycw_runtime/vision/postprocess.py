from __future__ import annotations

import math
from typing import Any

try:
    import numpy as np  # type: ignore
except Exception:  # pragma: no cover - optional runtime dependency
    np = None  # type: ignore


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


def _sigmoid(x: Any) -> Any:
    x_clipped = np.clip(x, -40.0, 40.0)
    return 1.0 / (1.0 + np.exp(-x_clipped))


def _nms_xyxy(boxes: Any, scores: Any, iou_threshold: float, max_det: int) -> list[int]:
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
    mask_crop: Any,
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
