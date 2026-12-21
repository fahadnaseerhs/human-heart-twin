"""M0-T5 S0-32: does Gradio's Model3D animate the 10 GLB frames?

C04 already chose three.js + NiiVue. This script answers the remaining
question honestly rather than by assertion: could the much simpler Gradio
`Model3D` component have carried the beating heart on its own?

Two things are tested, because they are different questions:

1. **One static frame.** Does `Model3D` render our GLB at all?
2. **The frame sequence.** Can the ten frames be played as an animation? A
   `Model3D` holds one file, so the only way is to swap its value on a timer.
   The component reloads and re-frames the model on every swap, which is what
   the screenshot is for: the Researcher looks and records yes or no.

Run:
    pip install -e ".[viewer]"
    python scripts/gradio_smoke.py            # serves on http://127.0.0.1:7860
    python scripts/gradio_smoke.py --check    # headless: just report what exists
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
FRAMES_DIR = REPO / "viewer" / "frames"


def frame_paths() -> list[Path]:
    frames = sorted(FRAMES_DIR.glob("frame_*.glb"))
    if not frames:
        raise SystemExit(f"No GLB frames in {FRAMES_DIR}. Run the M0-T5 S0-30 frame generator first.")
    return frames


def report() -> int:
    """Headless summary: what is on disk and what Gradio offers."""
    frames = frame_paths()
    print(f"{len(frames)} GLB frames in {FRAMES_DIR}")
    print(f"  first: {frames[0].name} ({frames[0].stat().st_size / 1024:.0f} KB)")
    print(f"  last:  {frames[-1].name} ({frames[-1].stat().st_size / 1024:.0f} KB)")

    try:
        import gradio as gr
    except ImportError:
        print("gradio is not installed. `pip install -e \".[viewer]\"` to run this check.")
        return 1

    print(f"gradio {gr.__version__}")
    params = set(gr.Model3D.__init__.__code__.co_varnames)
    animation_params = sorted(p for p in params if "anim" in p.lower() or "play" in p.lower())
    print(f"Model3D constructor parameters: {len(params)}")
    print(f"  animation/playback parameters: {animation_params or 'NONE'}")
    print()
    print("Model3D takes a single file and has no frame-sequence player, so a 10-file")
    print("animation can only be driven by swapping its value on a timer. Start the app")
    print("without --check and look at whether that reads as a smooth beat.")
    return 0


def build_app():
    import gradio as gr

    frames = frame_paths()

    with gr.Blocks(title="M0-T5 S0-32 Gradio Model3D check") as demo:
        gr.Markdown(
            "## M0-T5 S0-32 — Gradio `Model3D` viewer check\n"
            "**Question:** can Gradio animate the 10 GLB frames the way three.js does?\n\n"
            "Press **Play** and watch. Record yes or no in the C04 decision note."
        )
        with gr.Row():
            viewer = gr.Model3D(value=str(frames[0]), label="frame", height=420)
        with gr.Row():
            slider = gr.Slider(0, len(frames) - 1, value=0, step=1, label="frame index")
            play = gr.Button("Play one cycle", variant="primary")
        status = gr.Markdown(f"frame 0 of {len(frames) - 1}")

        def show(index: int):
            i = int(index) % len(frames)
            return str(frames[i]), f"frame {i} of {len(frames) - 1}"

        slider.change(show, inputs=slider, outputs=[viewer, status])

        def cycle():
            """Yield every frame as fast as Gradio will stream them (25 fps target)."""
            import time

            for i in range(len(frames) * 2):
                index = i % len(frames)
                yield str(frames[index]), f"frame {index} of {len(frames) - 1}"
                time.sleep(0.04)

        play.click(cycle, outputs=[viewer, status])

    return demo


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="headless report, do not serve")
    parser.add_argument("--port", type=int, default=7860)
    args = parser.parse_args(argv)

    if args.check:
        return report()

    report()
    print()
    build_app().launch(server_name="127.0.0.1", server_port=args.port, share=False, inbrowser=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
