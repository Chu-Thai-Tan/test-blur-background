# Browser-Side Webcam Background Blur — Research Sandbox

A Vite + React + TypeScript app for experimenting with real-time background blur entirely in the browser — no server, no native plugin, no cloud API.

## Goal

Re-implement the webcam background blur feature from scratch, then use it as a testbed to visually compare rendering decisions side by side.

The two main axes of experimentation:

**1. Bleed prevention** — when the blur kernel is computed at half resolution and upscaled, blurred background pixels can "bleed" into the edges of the person. The right panel applies a correction (`blurredColor = mix(blurredColor, color, personMask)`) before the final composite; the left panel does not. The goal is to see with your own eyes whether and when this matters.

**2. Blur shape parameters** — blur strength is controlled by two independent knobs:
- **Blur Intensity** (pass count) — how many times the Gaussian kernel is applied. More passes = softer, more diffused blur.
- **Blur Deviation (σ)** — the standard deviation multiplier for sample offsets. Higher σ = wider kernel reach per pass.

These interact differently. Intensity is cheap to add but blurs in one axis at a time (separable filter). Deviation spreads each pass further but can produce banding at extreme values. Comparing them live in the browser is the point.

## How it works

The pipeline runs entirely on the GPU via WebGL2:

```
Camera track
    └─ hidden <video> element
         └─ WebGL2 pipeline (hidden canvas, 2× width)
              ├─ ResizingStage      — downscale frame to 160×96 for TFLite
              ├─ TFLite inference   — BodyPix-style segmentation model (WASM)
              ├─ SoftmaxStage       — convert raw logits to segmentation mask texture
              ├─ JointBilateralFilterStage — upsample mask to full res, edge-aware smoothing
              ├─ BlurPass           — separable Gaussian blur on background at half-res
              ├─ BlendPassLeft      — composite without bleed prevention → left half of canvas
              └─ BlendPassRight     — composite with bleed prevention    → right half of canvas
                       │
              drawImage() copies each half to a separate 2D canvas
                       │
         ┌─────────────┴──────────────┐
    canvasLeft                   canvasRight
  (no bleed fix)              (with bleed fix)

+ canvasOrig draws raw videoEl frame each loop for reference
```

All segmentation runs client-side using a TFLite WASM model. No frames leave the browser.

## UI

When blur is enabled, three panels appear side by side at full 16:9 resolution:

| Original | Without bleed prevent | With bleed prevent |
|----------|-----------------------|--------------------|

Two sliders let you tune the blur live:
- **Blur Intensity** (1–15 passes)
- **Blur Deviation σ** (0.5–8.0)

## Project structure

```
src/
  App.tsx              — React UI, camera lifecycle, render loop
  App.css              — layout and panel styles

studio/
  webgl2Pipeline.ts    — top-level pipeline builder, ties all stages together
  backgroundBlurStage.ts   — blur pass + two blend pass variants (core comparison logic)
  jointBilateralFilterStage.ts — edge-aware mask upsampling
  resizingStage.ts     — downscale input frame for TFLite
  softmaxStage.ts      — convert segmentation logits to mask texture
  loadTFLiteModel.ts   — loads and initialises the TFLite WASM module
  webglHelper.ts       — shared WebGL2 utilities (shader compile, texture create, etc.)
  timerHelper.ts / timerHelper.web.ts / timerWorker.ts — frame timing utilities
```

## Run locally

```bash
bun i
bun dev
```

Requires a browser with WebGL2 and WebAssembly support (all modern browsers).

---

## Future improvements

> _The ideas below were AI-generated (Claude) as a starting point for further exploration._

### Model

**Drop-in model comparison**
The current model is a BodyPix-style TFLite network running at 160×96. A useful next step is a side-by-side model comparison UI: load two different `.tflite` files and route each through its own resizing/softmax/bilateral pipeline. Candidates to compare:
- [MediaPipe Selfie Segmentation](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter) — 256×256 input, ships two variants (general vs landscape). Already quantized, browser-ready.
- [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/) — opens the door to models converted from PyTorch (e.g. MODNet, RVM) without the TFLite toolchain.
- [TensorFlow.js with WebGPU backend](https://www.tensorflow.org/js) — avoids the WASM bridge entirely for models that fit the tfjs format.

**Train a smaller, sharper model**
The 160×96 resolution is the main limit on mask quality. Training a custom lightweight model could help here:
- Use a dataset like [Human Matting](https://github.com/PeterL1n/RobustVideoMatting) or [COCO People](https://cocodataset.org/) cropped to webcam-like framing (shoulders up, front-facing).
- Target an architecture that runs well at 256×144 or 320×180 without exceeding ~2ms inference — MobileNetV3 encoder with a tiny FPN decoder is a reasonable starting point.
- Export to TFLite with `float16` or `int8` quantization. The pipeline already handles the WASM runtime; swapping the `.bin` file is the only change needed.
- Evaluate with a frame-by-frame mask IoU metric against ground truth rather than just eyeballing it — this makes model comparisons repeatable.

**Temporal consistency**
Per-frame inference produces flickering mask edges, especially on hair and motion blur. Options:
- Pass the previous frame's mask as an extra input channel (cheap, ~1ms, but needs model retraining).
- Apply an exponential moving average on the mask texture in a WebGL shader between frames — no retraining required, tunable with a single alpha uniform.
- Investigate [RVM (Robust Video Matting)](https://github.com/PeterL1n/RobustVideoMatting) which has recurrent hidden state baked in and handles temporal consistency natively.

---

### Masking / post-processing

**Guided filter instead of joint bilateral filter**
The current `JointBilateralFilterStage` uses a Gaussian-weighted bilateral kernel. A guided filter using the input frame as the guidance image tends to preserve hard edges better and is cheaper to compute at full resolution. Worth implementing as a drop-in stage replacement and comparing with the bilateral approach in the same side-by-side UI.

**Dilate/erode the mask before smoothing**
The segmentation model often misses thin strands of hair or over-segments at loose clothing edges. A 1–2 pixel morphological dilation before the bilateral filter step can recover some of those edge pixels. Erode first to shrink uncertain regions, then dilate to expand confirmed ones. Both are simple max/min pool operations in a fragment shader.

**Adaptive coverage**
The current `smoothstep(u_coverage.x, u_coverage.y, personMask)` uses fixed `[0, 1]` coverage. Exposing this as two sliders — inner threshold (where person definitely is) and outer threshold (where it definitely isn't) — would let you tighten the mask boundary interactively and see the effect live on both blend variants.

**Chroma-key assist**
For controlled environments (green screen, plain wall), a chroma-key pre-pass that generates a coarse mask could be blended with the neural mask. The neural model handles complex scenes; the chroma key handles edge precision in ideal conditions. The composite mask would be more reliable than either alone.

---

### Streaming / performance

**OffscreenCanvas + Worker**
The entire WebGL pipeline can be moved to a Web Worker using `OffscreenCanvas`. This frees the main thread from GPU submission overhead and keeps the UI at 60 fps even when inference stalls. The worker posts the rendered frame back via `ImageBitmap` transfer.

**WebCodecs for frame capture**
Instead of `texImage2D(gl.TEXTURE_2D, ..., videoEl)`, use the [WebCodecs VideoFrame API](https://developer.mozilla.org/en-US/docs/Web/API/VideoFrame) to pull frames. This avoids an extra composited-frame copy and gives access to raw YUV data, which could skip the RGB conversion step in the resizing shader.

**WebGPU compute shaders**
The bilateral filter and blur pass are the GPU bottlenecks at high resolutions. WebGPU compute shaders allow tiled execution with shared memory, which is significantly faster than WebGL2 fragment shaders for neighbourhood operations. The pipeline architecture (stages with render/cleanUp) maps naturally to WebGPU pipelines.

**Adaptive inference rate**
Segmentation doesn't need to run at 30 fps — the background rarely changes that fast. Running inference every 2–3 frames and reusing the last mask in between halves GPU/WASM time. The blend stage still runs every frame with the cached mask, so motion of the person's outline lags slightly but the blur itself stays smooth. Tunable as a skip-frame slider.

**MediaStreamTrack processor (Insertable Streams)**
To export the blurred video as a real `MediaStream` (usable in WebRTC calls, `MediaRecorder`, etc.), wrap the output canvas in a `MediaStreamTrackProcessor` / `MediaStreamTrackGenerator` pair. The render loop posts `VideoFrame` objects into the generator's writable stream. This makes the blur drop-in compatible with any downstream API that accepts a `MediaStream`.
