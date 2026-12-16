from __future__ import annotations

import base64
import io
import json
import struct
from pathlib import Path
from typing import Iterable

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
from PIL import Image  # noqa: E402

from ycw_runtime.protocol.models import ProtocolEnvelope
from ycw_runtime.protocol.ndjson import NdjsonTransport
from ycw_runtime.runtime.manager import RuntimeManager
from ycw_runtime.vision.yolo_engine import VisionEngine, VisionEngineError


# ---------------------------------------------------------------------------
# Minimal dependency-free ONNX Protobuf encoder (builds real InferenceSession models)
# ---------------------------------------------------------------------------

def _varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            break
    return bytes(out)


def _tag(field: int, wire: int) -> bytes:
    return _varint((field << 3) | wire)


def _ld(field: int, data: bytes) -> bytes:
    return _tag(field, 2) + _varint(len(data)) + data


def _vi(field: int, val: int) -> bytes:
    return _tag(field, 0) + _varint(val)


def _tensor_proto_float(name: str, arr: np.ndarray) -> bytes:
    parts = [
        *(_vi(1, int(d)) for d in arr.shape),  # dims
        _vi(2, 1),  # data_type = FLOAT (1)
        _ld(8, name.encode("utf-8")),  # name
        _ld(9, arr.astype(np.float32).tobytes()),  # raw_data
    ]
    return b"".join(parts)


def _value_info_float(name: str, shape: Iterable[int]) -> bytes:
    dim_msgs = b"".join(_ld(1, _vi(1, int(d))) for d in shape)  # TensorShapeProto.dim
    tensor_type = _vi(1, 1) + _ld(2, dim_msgs)  # elem_type=FLOAT, shape
    type_proto = _ld(1, tensor_type)  # tensor_type
    return _ld(1, name.encode("utf-8")) + _ld(2, type_proto)


def _const_node(output_name: str, arr: np.ndarray) -> bytes:
    t_proto = _tensor_proto_float(f"{output_name}_val", arr)
    # AttributeProto: name="value", t=t_proto, type=TENSOR (4)
    attr = (
        _ld(1, b"value")
        + _ld(5, t_proto)
        + _vi(20, 4)
    )
    return (
        _ld(2, output_name.encode("utf-8"))  # output
        + _ld(4, b"Constant")  # op_type
        + _ld(5, attr)  # attribute
    )


def build_yolo_constant_onnx(
    path: Path,
    outputs: list[tuple[str, np.ndarray]],
    input_size: int = 320,
) -> Path:
    """
    Constructs a valid ONNX ModelProto (IR v8, opset 13) executable by onnxruntime.InferenceSession.
    Reads input image tensor [1, 3, input_size, input_size] and emits YOLO-shaped outputs.
    """
    nodes = b"".join(_ld(1, _const_node(name, arr)) for name, arr in outputs)
    graph_inputs = _ld(11, _value_info_float("images", [1, 3, input_size, input_size]))
    graph_outputs = b"".join(
        _ld(12, _value_info_float(name, arr.shape)) for name, arr in outputs
    )
    graph = (
        nodes
        + _ld(2, b"yolo_test_graph")
        + graph_inputs
        + graph_outputs
    )
    opset = _ld(1, b"") + _vi(2, 13)  # domain="", version=13
    model = (
        _vi(1, 8)  # ir_version = 8
        + _ld(8, opset)  # opset_import
        + _ld(7, graph)  # graph
    )
    path.write_bytes(model)
    return path


def make_jpeg_b64(width: int = 320, height: int = 240) -> str:
    img = Image.new("RGB", (width, height), (30, 60, 110))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_vision_engine_detection_seg_pose_and_memory_unload(tmp_path: Path) -> None:
    engine = VisionEngine(idle_ttl_sec=60.0)
    frame_b64 = make_jpeg_b64(320, 240)

    # 1. Detection ONNX [1, 84, 256] (two overlapping boxes for class 0 'person', one class 41 'cup')
    det_out = np.zeros((1, 84, 256), dtype=np.float32)
    # Anchor 0: person at (160, 160, 100, 140), conf 0.91
    det_out[0, :4, 0] = [160.0, 160.0, 100.0, 140.0]
    det_out[0, 4 + 0, 0] = 0.91
    # Anchor 1: overlapping person (should be suppressed by NMS), conf 0.65
    det_out[0, :4, 1] = [162.0, 162.0, 98.0, 138.0]
    det_out[0, 4 + 0, 1] = 0.65
    # Anchor 2: cup at (80, 120, 40, 50), conf 0.82
    det_out[0, :4, 2] = [80.0, 120.0, 40.0, 50.0]
    det_out[0, 4 + 41, 2] = 0.82

    det_path = build_yolo_constant_onnx(
        tmp_path / "yolo11n.onnx", [("output0", det_out)], input_size=320
    )

    load_res = engine.load_model(
        model_id="yolo11n-detect",
        task="detection",
        model_path=str(det_path),
        execution_provider="cpu",
    )
    assert load_res["loaded"] is True
    assert load_res["executionProvider"] == "CPUExecutionProvider"

    inf_det = engine.infer_frame(
        model_id="yolo11n-detect",
        task="detection",
        image_base64=frame_b64,
        input_size=320,
        confidence_threshold=0.35,
        iou_threshold=0.45,
    )
    assert len(inf_det["detections"]) == 2
    labels = {d["label"] for d in inf_det["detections"]}
    assert labels == {"person", "cup"}
    assert inf_det["timings"]["totalMs"] >= 0.0

    # Class filter restricts to 'cup'
    inf_filtered = engine.infer_frame(
        model_id="yolo11n-detect",
        task="detection",
        image_base64=frame_b64,
        input_size=320,
        class_filter=["cup"],
    )
    assert len(inf_filtered["detections"]) == 1
    assert inf_filtered["detections"][0]["label"] == "cup"

    # 2. Segmentation ONNX: output0 [1, 116, 256], output1 [1, 32, 16, 16]
    seg_out0 = np.zeros((1, 116, 256), dtype=np.float32)
    seg_out0[0, :4, 0] = [160.0, 160.0, 120.0, 120.0]
    seg_out0[0, 4 + 0, 0] = 0.88
    seg_out0[0, 84:116, 0] = 1.0  # positive mask coeffs
    protos = np.ones((1, 32, 16, 16), dtype=np.float32) * 0.25

    seg_path = build_yolo_constant_onnx(
        tmp_path / "yolo11n-seg.onnx",
        [("output0", seg_out0), ("output1", protos)],
        input_size=320,
    )

    # Loading segmentation model replaces detection model (single-active-model residency)
    engine.load_model(
        model_id="yolo11n-seg",
        task="segmentation",
        model_path=str(seg_path),
        execution_provider="cpu",
    )
    assert engine.get_status()["modelId"] == "yolo11n-seg"

    inf_seg = engine.infer_frame(
        model_id="yolo11n-seg",
        task="segmentation",
        image_base64=frame_b64,
        input_size=320,
    )
    assert len(inf_seg["detections"]) == 1
    det0 = inf_seg["detections"][0]
    assert det0["label"] == "person"
    assert "polygon" in det0 and len(det0["polygon"]) >= 4

    # 3. Pose Estimation ONNX: [1, 56, 256] (4 box + 1 person conf + 17*3 keypoints)
    pose_out = np.zeros((1, 56, 256), dtype=np.float32)
    pose_out[0, :4, 0] = [160.0, 160.0, 100.0, 180.0]
    pose_out[0, 4, 0] = 0.94
    for kp_idx in range(17):
        base = 5 + kp_idx * 3
        pose_out[0, base, 0] = 140.0 + kp_idx * 2.0
        pose_out[0, base + 1, 0] = 100.0 + kp_idx * 4.0
        pose_out[0, base + 2, 0] = 0.90 if kp_idx < 10 else 0.15

    pose_path = build_yolo_constant_onnx(
        tmp_path / "yolo11n-pose.onnx", [("output0", pose_out)], input_size=320
    )
    inf_pose = engine.infer_frame(
        model_id="yolo11n-pose",
        task="pose",
        image_base64=frame_b64,
        model_path=str(pose_path),
        input_size=320,
        keypoint_threshold=0.5,
    )
    assert len(inf_pose["detections"]) == 1
    kps = inf_pose["detections"][0]["keypoints"]
    assert len(kps) == 10
    assert kps[0]["name"] == "nose"
    assert 0.0 <= kps[0]["x"] <= 1.0

    # 4. Explicit unload clears model & releases session
    unload_res = engine.unload_model()
    assert unload_res["unloaded"] is True
    assert unload_res["previousModelId"] == "yolo11n-pose"
    assert engine.get_status()["loaded"] is False

    # Missing model raises structured 404 VisionEngineError
    with pytest.raises(VisionEngineError) as exc:
        engine.load_model(
            model_id="missing",
            task="detection",
            model_path=str(tmp_path / "does-not-exist.onnx"),
        )
    assert exc.value.code == "model_not_found"


def test_runtime_manager_vision_ndjson_roundtrip(tmp_path: Path) -> None:
    import asyncio

    async def _run() -> None:
        out_buf = io.BytesIO()
        transport = NdjsonTransport(out_stream=out_buf)
        manager = RuntimeManager(transport=transport)

        det_out = np.zeros((1, 84, 256), dtype=np.float32)
        det_out[0, :4, 0] = [160.0, 160.0, 80.0, 80.0]
        det_out[0, 4 + 63, 0] = 0.87  # laptop
        onnx_path = build_yolo_constant_onnx(
            tmp_path / "rt-yolo.onnx", [("output0", det_out)], input_size=320
        )

        try:
            load_env = ProtocolEnvelope(
                type="vision_load_model",
                requestId="req_v_load",
                correlationId="corr_v",
                payload={
                    "modelId": "yolo11n-detect",
                    "task": "detection",
                    "modelPath": str(onnx_path),
                    "executionProvider": "cpu",
                },
            )
            await manager._run_isolated_request(load_env)

            infer_env = ProtocolEnvelope(
                type="vision_infer_frame",
                requestId="req_v_infer",
                correlationId="corr_v",
                payload={
                    "modelId": "yolo11n-detect",
                    "task": "detection",
                    "imageBase64": make_jpeg_b64(320, 240),
                    "inputSize": 320,
                    "confidenceThreshold": 0.35,
                },
            )
            await manager._run_isolated_request(infer_env)

            unload_env = ProtocolEnvelope(
                type="vision_unload_model",
                requestId="req_v_unload",
                correlationId="corr_v",
                payload={"reason": "TEST_DONE"},
            )
            await manager._run_isolated_request(unload_env)

            frames = [
                json.loads(line)
                for line in out_buf.getvalue().decode("utf-8").splitlines()
                if line.strip()
            ]
            assert [f["type"] for f in frames] == [
                "vision_load_result",
                "vision_infer_result",
                "vision_unload_result",
            ]
            assert frames[0]["payload"]["loaded"] is True
            assert frames[1]["payload"]["detections"][0]["label"] == "laptop"
            assert frames[2]["payload"]["unloaded"] is True
        finally:
            await manager.shutdown()

    asyncio.run(_run())
