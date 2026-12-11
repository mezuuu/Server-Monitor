import { useEffect, useRef, useState } from "react";
import type { DeployedApp, PreviewInfo } from "../types";

interface LiveSitePreviewProps {
  project: DeployedApp;
  preview: PreviewInfo | null;
  previewLoading: boolean;
  onReloadPreview: () => void;
  onExposeTunnel?: () => void;
  onStartService?: () => void;
  canExpose: boolean;
  actionBusy: boolean;
}

const DESKTOP_W = 1280;
const DESKTOP_H = 800;

export function LiveSitePreview({
  project,
  preview,
  previewLoading,
  onReloadPreview,
  onExposeTunnel,
  onStartService,
  canExpose,
  actionBusy,
}: LiveSitePreviewProps) {
  const frameBoxRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.32);
  const [iframeTick, setIframeTick] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  useEffect(() => {
    const el = frameBoxRef.current;
    if (!el) return;
    const updateScale = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(w / DESKTOP_W);
    };
    updateScale();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.name, project.public_url, preview?.reachable, preview?.is_html]);

  useEffect(() => {
    setIframeLoaded(false);
  }, [project.name, project.public_url, iframeTick]);

  const isOnline = project.pm2_status === "online";
  const publicUrl = project.public_url || "";
  const isSafeExternalHttps =
    /^https:\/\//i.test(publicUrl) &&
    project.name !== "server-monitor" &&
    (!window.location.origin || !publicUrl.startsWith(window.location.origin));

  // Render live sandboxed cross-origin iframe when HTML app is reachable & allows framing
  const canRenderIframe = Boolean(
    isOnline &&
      isSafeExternalHttps &&
      (!preview || (preview.reachable && preview.is_html && preview.frame_allowed))
  );

  const iframeSrc = canRenderIframe
    ? `${publicUrl}${publicUrl.includes("?") ? "&" : "?"}_ratel_preview=${iframeTick}`
    : "";

  const triggerReload = () => {
    setIframeTick((t) => t + 1);
    onReloadPreview();
  };

  return (
    <div className="vc-preview-card">
      <div className="vc-preview-chrome">
        <div className="vc-preview-chrome-left">
          <span
            className={`vc-preview-dot ${
              isOnline && (!preview || preview.reachable)
                ? preview?.warnings?.length
                  ? "dot-warn"
                  : "dot-ok"
                : "dot-err"
            }`}
            aria-hidden="true"
          />
          <span className="mono truncate vc-preview-url">
            {preview?.title || publicUrl.replace(/^https?:\/\//, "") || project.name}
          </span>
        </div>
        <div className="vc-preview-chrome-right">
          {preview?.reachable && (
            <span className="pill-mini pill-user mono">
              {preview.http_status} &middot; {preview.latency_ms}ms
            </span>
          )}
          <button
            type="button"
            className="vc-icon-btn"
            title="Reload live preview & health check"
            disabled={previewLoading}
            onClick={triggerReload}
          >
            {previewLoading ? "..." : "Reload"}
          </button>
        </div>
      </div>

      <div ref={frameBoxRef} className="vc-preview-viewport">
        {canRenderIframe ? (
          <>
            {!iframeLoaded && (
              <div className="vc-preview-loading">Loading live preview...</div>
            )}
            <iframe
              key={`${project.name}-${iframeTick}`}
              title={`Live preview of ${project.name}`}
              src={iframeSrc}
              sandbox="allow-scripts allow-same-origin"
              referrerPolicy="no-referrer"
              className="vc-preview-iframe"
              onLoad={() => setIframeLoaded(true)}
              style={{
                width: `${DESKTOP_W}px`,
                height: `${DESKTOP_H}px`,
                transform: `scale(${scale})`,
              }}
            />
            <a
              href={publicUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="vc-preview-overlay-link"
              aria-label={`Open ${project.name} in new tab`}
            >
              <span className="vc-preview-visit-pill">Open Live Site ↗</span>
            </a>
          </>
        ) : !isOnline ? (
          <div className="vc-preview-fallback">
            <strong className="mono">{project.name} is offline</strong>
            <p className="nd-sub">Service is stopped or not running in PM2.</p>
            {!project.protected && project.name !== "tunnel-manager" && onStartService && (
              <button
                type="button"
                className="btn btn-live btn-sm"
                disabled={actionBusy}
                onClick={onStartService}
              >
                Start Service
              </button>
            )}
          </div>
        ) : preview && preview.reachable && !preview.is_html ? (
          <div className="vc-preview-api">
            <div className="vc-preview-api-head">
              <span className="pill-mini pill-ok mono">HTTP {preview.http_status}</span>
              <span className="mono nd-sub">{preview.content_type || "API endpoint"}</span>
            </div>
            <pre className="vc-preview-api-body">
              {preview.snippet || "(Empty response body)"}
            </pre>
          </div>
        ) : (
          <div className="vc-preview-fallback">
            <strong className="mono">
              {preview?.title ||
                (project.name === "server-monitor"
                  ? "Ratel Cell Server Monitor (Current Dashboard)"
                  : project.name)}
            </strong>
            <p className="nd-sub">
              {project.name === "server-monitor"
                ? "Self-embedding is disabled to prevent recursive dashboard framing."
                : preview && !preview.frame_allowed && preview.reachable
                ? preview.description || "This application sets X-Frame-Options/CSP and cannot be embedded."
                : !publicUrl
                ? "Expose a Cloudflare Tunnel public URL to enable live browser preview."
                : preview?.warnings?.[0] || "Waiting for live HTTP response..."}
            </p>
            <div className="row-btns">
              {publicUrl && (
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-live btn-sm"
                >
                  Open in New Tab ↗
                </a>
              )}
              {!publicUrl && canExpose && onExposeTunnel && (
                <button
                  type="button"
                  className="btn btn-live btn-sm"
                  disabled={actionBusy}
                  onClick={onExposeTunnel}
                >
                  Expose Public URL
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="vc-preview-stats">
        <div>
          <span className="vc-meta-k">Stack</span>
          <strong className="mono">{project.stack || project.mode}</strong>
        </div>
        <div>
          <span className="vc-meta-k">Port</span>
          <strong className="mono">{project.port ? `:${project.port}` : "N/A"}</strong>
        </div>
        <div>
          <span className="vc-meta-k">CPU / RAM</span>
          <strong className="mono">
            {project.cpu ?? 0}% / {project.mem_mb} MB
          </strong>
        </div>
        <div>
          <span className="vc-meta-k">PID / Restarts</span>
          <strong className="mono">
            {project.pid || "-"} / {project.restarts ?? 0}
          </strong>
        </div>
      </div>
    </div>
  );
}
