"""Local, opt-in TripoSR backend. No imports from the upstream stack in default mode."""
import argparse
import sys
from pathlib import Path


def block_network(event, args):
    # A guard against accidental HTTP/cache downloads by Python dependencies.
    # This is not an OS sandbox for untrusted Python extensions.
    if event in {"socket.connect", "socket.connect_ex", "socket.getaddrinfo",
                 "socket.gethostbyname", "socket.gethostbyaddr", "socket.sendto"}:
        raise RuntimeError("Network calls are disabled in the Formfield inference worker.")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--repo", type=Path, required=True)
    p.add_argument("--weights", type=Path, required=True)
    p.add_argument("--device", required=True)
    p.add_argument("--resolution", type=int, required=True)
    p.add_argument("source", type=Path)
    p.add_argument("target", type=Path)
    args = p.parse_args()
    sys.addaudithook(block_network)

    from PIL import Image, UnidentifiedImageError

    try:
        with Image.open(args.source, formats=["PNG"]) as im:
            if im.width > 640 or im.height > 640 or getattr(im, "n_frames", 1) != 1:
                raise ValueError("image dimensions or frame count")
            im.verify()
        with Image.open(args.source, formats=["PNG"]) as im:
            rgba = im.convert("RGBA")
        alpha = rgba.getchannel("A")
        box = alpha.point(lambda v: 255 if v > 25 else 0).getbbox()
        if box is None or min(box[2] - box[0], box[3] - box[1]) < 3:
            raise ValueError("empty foreground")
        fg = rgba.crop(box)
        fg.thumbnail((434, 434), Image.Resampling.LANCZOS)
        image = Image.new("RGB", (512, 512), (128, 128, 128))
        image.paste(fg, ((512 - fg.width)//2, (512 - fg.height)//2), fg.getchannel("A"))
    except (OSError, SyntaxError, ValueError, UnidentifiedImageError) as error:
        print(error, file=sys.stderr)
        return 2

    sys.path.insert(0, str(args.repo.resolve()))
    import numpy as np
    import torch
    from tsr.system import TSR
    from tsr.utils import to_gradio_3d_orientation

    if args.device == "cpu":
        torch.set_num_threads(min(6, torch.get_num_threads()))
    elif not torch.cuda.is_available():
        raise RuntimeError("CUDA requested but not available to the local PyTorch install.")
    model = TSR.from_pretrained(str(args.weights.resolve()), config_name="config.yaml", weight_name="model.ckpt")
    model.renderer.set_chunk_size(8192)
    model.to(args.device).eval()
    with torch.inference_mode():
        scene = model([image], device=args.device)
        mesh, = model.extract_mesh(scene, True, resolution=args.resolution)
    if (not 3 <= len(mesh.vertices) <= 1_000_000 or not 1 <= len(mesh.faces) <= 2_000_000
            or not np.isfinite(mesh.vertices).all() or np.max(np.ptp(mesh.vertices, axis=0)) <= 1e-8):
        raise RuntimeError("TripoSR returned an empty, oversized or invalid mesh.")
    mesh = to_gradio_3d_orientation(mesh)
    mesh.export(str(args.target.resolve()), file_type="glb", include_normals=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
