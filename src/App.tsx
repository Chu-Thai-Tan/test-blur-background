import { useEffect, useRef, useState } from "react";
import { loadTFLiteModel } from "../studio/loadTFLiteModel";
import type { TFLite } from "../studio/loadTFLiteModel";
import { buildWebGL2Pipeline } from "../studio/webgl2Pipeline";
import { createTimerWorker } from "../studio/timerHelper.web";
import reactLogo from "./assets/react.svg";
import typescriptLogo from "./assets/typescript.svg";
import webglLogo from "./assets/webgl.svg";
import tfliteLogo from "./assets/tflite.svg";
import githubLogo from "./assets/github.svg";
import "./App.css";

function App() {
  const [cameraOn, setCameraOn] = useState(false);
  const [blurOn, setBlurOn] = useState(false);
  const [blurLoading, setBlurLoading] = useState(false);
  const [blurPasses, setBlurPasses] = useState(6);
  const [deviation, setDeviation] = useState(1);
  const deviationRef = useRef(1);

  // Visible elements
  const videoRef = useRef<HTMLVideoElement>(null); // raw camera preview (blur off)
  const canvasOrigRef = useRef<HTMLCanvasElement>(null); // original camera
  const canvasLeftRef = useRef<HTMLCanvasElement>(null); // variant A: no bleed prevent
  const canvasRightRef = useRef<HTMLCanvasElement>(null); // variant B: with bleed prevent

  // Hidden WebGL canvas — pipeline renders here (2× width), we copy each half to the 2D canvases
  const webglCanvasRef = useRef<HTMLCanvasElement>(null);

  // Camera stream
  const streamRef = useRef<MediaStream | null>(null);

  // TFLite model — cached after first load
  const tfliteRef = useRef<TFLite | null>(null);

  // Blur pipeline refs
  const pipelineRef = useRef<ReturnType<typeof buildWebGL2Pipeline> | null>(
    null,
  );
  const animFrameRef = useRef<number>(0);
  const isRenderingRef = useRef(false);
  const blurPassesRef = useRef(6);

  // ── Camera ──────────────────────────────────────────────────────────────

  const startCamera = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 1280, height: 720 },
      audio: false,
    });
    streamRef.current = stream;

    const video = videoRef.current!;
    video.srcObject = stream;
    await video.play();

    setCameraOn(true);
  };

  const stopCamera = () => {
    if (blurOn) disableBlur();

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;

    const video = videoRef.current;
    if (video) video.srcObject = null;

    setCameraOn(false);
  };

  // ── Blur — mirrors blurCamera from WebrtcStore ───────────────────────────

  const enableBlur = async (track: MediaStreamTrack) => {
    setBlurLoading(true);
    try {
      if (!tfliteRef.current) {
        tfliteRef.current = await loadTFLiteModel();
      }

      // Hidden video element fed by the camera track
      const stream = new MediaStream();
      stream.addTrack(track);
      const videoEl = document.createElement("video");
      videoEl.srcObject = stream;
      videoEl.muted = true;
      videoEl.playsInline = true;
      const frameW = track.getSettings().width || 0;
      const frameH = track.getSettings().height || 0;
      videoEl.width = frameW;
      videoEl.height = frameH;
      await videoEl.play();

      // Hidden WebGL canvas: 2× wide so the pipeline renders both variants side by side
      const webglEl = webglCanvasRef.current!;
      webglEl.width = frameW * 2;
      webglEl.height = frameH;

      // Each visible canvas shows one variant at the correct 16:9 resolution
      const canvasOrig = canvasOrigRef.current!;
      const canvasLeft = canvasLeftRef.current!;
      const canvasRight = canvasRightRef.current!;
      canvasOrig.width = frameW;
      canvasOrig.height = frameH;
      canvasLeft.width = frameW;
      canvasLeft.height = frameH;
      canvasRight.width = frameW;
      canvasRight.height = frameH;

      const timerWorker = createTimerWorker();
      const pipeline = buildWebGL2Pipeline(
        videoEl,
        webglEl,
        tfliteRef.current,
        timerWorker,
      );
      pipeline.setBlurPasses(blurPassesRef.current);
      pipeline.setDeviation(deviationRef.current);
      pipelineRef.current = pipeline;

      isRenderingRef.current = true;
      setBlurOn(true);

      const ctxOrig = canvasOrig.getContext("2d")!;
      const ctxLeft = canvasLeft.getContext("2d")!;
      const ctxRight = canvasRight.getContext("2d")!;

      const renderLoop = () => {
        if (!isRenderingRef.current) return;
        pipeline.render();
        // Original camera frame
        ctxOrig.drawImage(videoEl, 0, 0, frameW, frameH);
        // Copy left half (variant A) and right half (variant B) to their own canvases
        ctxLeft.drawImage(webglEl, 0, 0, frameW, frameH, 0, 0, frameW, frameH);
        ctxRight.drawImage(
          webglEl,
          frameW,
          0,
          frameW,
          frameH,
          0,
          0,
          frameW,
          frameH,
        );
        animFrameRef.current = requestAnimationFrame(renderLoop);
      };
      animFrameRef.current = requestAnimationFrame(renderLoop);
    } catch (err) {
      console.error("Failed to enable blur:", err);
    } finally {
      setBlurLoading(false);
    }
  };

  const disableBlur = () => {
    isRenderingRef.current = false;
    cancelAnimationFrame(animFrameRef.current);
    pipelineRef.current?.cleanUp();
    pipelineRef.current = null;
    setBlurOn(false);
  };

  const handleBlurToggle = async () => {
    if (blurOn) {
      disableBlur();
    } else {
      const track = streamRef.current?.getVideoTracks()[0];
      if (track) await enableBlur(track);
    }
  };

  const handleBlurChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setBlurPasses(val);
    blurPassesRef.current = val;
    pipelineRef.current?.setBlurPasses(val);
  };

  const handleDeviationChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setDeviation(val);
    deviationRef.current = val;
    pipelineRef.current?.setDeviation(val);
  };

  useEffect(() => {
    return () => {
      if (isRenderingRef.current) disableBlur();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // ── UI ───────────────────────────────────────────────────────────────────

  return (
    <div className="studio">
      <h1 className="studio-title">Camera Background Blur</h1>
      <p className="studio-description">
        An experimentation sandbox — browser-only background blur via WebGL2 +
        TFLite. Compare bleed-prevention shader variants and tune blur
        parameters live. No frames leave your device.
      </p>

      {/* Hidden WebGL canvas — always in DOM so ref is available */}
      <canvas ref={webglCanvasRef} style={{ display: "none" }} />

      {/* Single view: raw camera or placeholder (shown when blur is off) */}
      <div
        className="preview-container"
        style={{ display: blurOn ? "none" : undefined }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          className={`preview-video${cameraOn ? " visible" : ""}`}
        />
        {!cameraOn && (
          <div className="preview-placeholder">
            <span>Camera is off</span>
          </div>
        )}
      </div>

      {/* Split view: three separate canvases (shown when blur is on) */}
      <div
        className="compare-row"
        style={{ display: blurOn ? "flex" : "none" }}
      >
        <div className="compare-panel">
          <canvas ref={canvasOrigRef} className="compare-canvas" />
          <span className="compare-label">Original</span>
        </div>
        <div className="compare-panel">
          <canvas ref={canvasLeftRef} className="compare-canvas" />
          <span className="compare-label">Without bleed prevent</span>
        </div>
        <div className="compare-panel">
          <canvas ref={canvasRightRef} className="compare-canvas" />
          <span className="compare-label">With bleed prevent</span>
        </div>
      </div>

      <div className="controls">
        <div className="btn-row">
          <button
            className={`btn-camera ${cameraOn ? "btn-stop" : "btn-start"}`}
            onClick={cameraOn ? stopCamera : startCamera}
          >
            {cameraOn ? "⏹ Stop Camera" : "▶ Start Camera"}
          </button>

          <button
            className={`btn-blur ${blurOn ? "btn-blur-active" : ""}`}
            onClick={handleBlurToggle}
            disabled={!cameraOn || blurLoading}
          >
            {blurLoading ? (
              <>
                <span className="spinner-sm" />
                Loading…
              </>
            ) : blurOn ? (
              "◉ Blur On"
            ) : (
              "○ Blur Off"
            )}
          </button>
        </div>

        <div className="slider-row">
          <label className="slider-label">
            <span>Blur Intensity</span>
            <span className="blur-value">{blurPasses}</span>
          </label>
          <input
            type="range"
            min={1}
            max={15}
            step={1}
            value={blurPasses}
            onChange={handleBlurChange}
            disabled={!blurOn}
            className="blur-slider"
          />
          <div className="slider-ticks">
            <span>Low</span>
            <span>High</span>
          </div>
        </div>

        <div className="slider-row">
          <label className="slider-label">
            <span>Blur Deviation (σ)</span>
            <span className="blur-value">{deviation.toFixed(1)}</span>
          </label>
          <input
            type="range"
            min={0.5}
            max={8}
            step={0.5}
            value={deviation}
            onChange={handleDeviationChange}
            disabled={!blurOn}
            className="blur-slider"
          />
          <div className="slider-ticks">
            <span>Tight</span>
            <span>Wide</span>
          </div>
        </div>
      </div>

      <footer className="studio-footer">
        <div className="footer-stack">
          <span className="footer-label">Built with</span>
          <div className="footer-logos">
            <img src={reactLogo} alt="React" title="React" className="footer-logo" />
            <img src={typescriptLogo} alt="TypeScript" title="TypeScript" className="footer-logo" />
            <img src={webglLogo} alt="WebGL2" title="WebGL2" className="footer-logo" />
            <img src={tfliteLogo} alt="TFLite WASM" title="TFLite WASM" className="footer-logo" />
            <img src="/vite.svg" alt="Vite" title="Vite" className="footer-logo" />
          </div>
        </div>
        <div className="footer-links">
          <a
            href="https://github.com/Chu-Thai-Tan/test-blur-background"
            target="_blank"
            rel="noopener noreferrer"
            className="footer-source-link"
          >
            <img src={githubLogo} alt="GitHub" className="footer-github-logo" />
            Source
          </a>
          <span className="footer-sep">·</span>
          <span className="footer-ref-label">Based on</span>
          <a
            href="https://github.com/Volcomix/virtual-background"
            target="_blank"
            rel="noopener noreferrer"
          >
            Volcomix/virtual-background
          </a>
          <span className="footer-sep">·</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
