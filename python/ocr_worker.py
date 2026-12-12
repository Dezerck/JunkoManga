"""JunkoManga OCR worker.

Two-stage Japanese manga OCR: comic-text-detector finds text blocks/lines, manga-ocr transcribes them
(both via mokuro's MangaPageOcr). Speaks JSON lines: one request per stdin line, one response per stdout line.
All library logging goes to stderr so stdout stays a clean protocol channel.
"""
import json
import sys
import traceback

PROTO = sys.stdout
sys.stdout = sys.stderr  # anything printed by libraries must not corrupt the protocol
try:
    PROTO.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
except Exception:
    pass

ocr = None
device = None


def send(obj):
    PROTO.write(json.dumps(obj, ensure_ascii=False) + "\n")
    PROTO.flush()


def init(req):
    global ocr, device
    import torch
    from mokuro.manga_page_ocr import MangaPageOcr

    want = req.get("device", "auto")
    if want == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("GPU (CUDA) was requested but PyTorch cannot see a CUDA device. Choose CPU or Auto in Settings > OCR.")
    force_cpu = want == "cpu"
    ocr = MangaPageOcr(force_cpu=force_cpu)
    device = "cuda" if (not force_cpu and torch.cuda.is_available()) else "cpu"
    return {"device": device, "model": "mokuro/comic-text-detector+manga-ocr-base"}


def page(req):
    from PIL import Image
    from mokuro.utils import imread
    import cv2

    img = imread(req["path"])
    H, W = img.shape[:2]
    _mask, mask_refined, blk_list = ocr.text_detector(img, refine_mode=1, keep_undetected_mask=True)
    blocks = []
    for blk in blk_list:
        x1, y1, x2, y2 = [float(v) for v in blk.xyxy]
        lines = []
        for line_idx, line in enumerate(blk.lines_array()):
            max_ratio = ocr.max_ratio_vert if blk.vertical else ocr.max_ratio_hor
            crops, _ = ocr.split_into_chunks(img, mask_refined, blk, line_idx, textheight=ocr.text_height,
                                             max_ratio=max_ratio, anchor_window=ocr.anchor_window)
            text = ""
            for crop in crops:
                if blk.vertical:
                    crop = cv2.rotate(crop, cv2.ROTATE_90_CLOCKWISE)
                text += ocr.mocr(Image.fromarray(crop))
            coords = [[float(p[0]) / W, float(p[1]) / H] for p in line.tolist()]
            lines.append({"text": text, "coords": coords})
        prob = getattr(blk, "prob", None)
        blocks.append({
            "box": [x1 / W, y1 / H, (x2 - x1) / W, (y2 - y1) / H],
            "vertical": bool(blk.vertical),
            "fontSize": float(getattr(blk, "font_size", 0) or 0),
            "confidence": float(prob) if prob is not None else None,
            "lines": lines,
        })
    return {"width": W, "height": H, "blocks": blocks}


def region(req):
    """Recognise a user-drawn rectangle directly with manga-ocr (no detection stage)."""
    from PIL import Image
    from mokuro.utils import imread

    img = imread(req["path"])
    H, W = img.shape[:2]
    x, y, w, h = req["box"]
    x1, y1 = max(0, int(x * W)), max(0, int(y * H))
    x2, y2 = min(W, int((x + w) * W)), min(H, int((y + h) * H))
    if x2 - x1 < 4 or y2 - y1 < 4:
        raise ValueError("Selected region is too small to recognise.")
    crop = img[y1:y2, x1:x2]
    text = ocr.mocr(Image.fromarray(crop))
    return {"text": text, "vertical": (y2 - y1) > (x2 - x1)}


HANDLERS = {"init": init, "page": page, "region": region, "ping": lambda req: {"pong": True}}


def main():
    send({"event": "hello"})
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        req = {}
        try:
            req = json.loads(raw)
            cmd = req.get("cmd")
            if cmd != "init" and cmd != "ping" and ocr is None:
                raise RuntimeError("OCR models are not loaded yet.")
            result = HANDLERS[cmd](req)
            send({"id": req.get("id"), "ok": True, "result": result})
        except Exception as e:  # report, never crash the worker on one bad page
            traceback.print_exc(file=sys.stderr)
            send({"id": req.get("id"), "ok": False, "error": f"{type(e).__name__}: {(str(e).splitlines() or [''])[0][:300]}"})


if __name__ == "__main__":
    main()
