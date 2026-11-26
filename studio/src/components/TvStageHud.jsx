import React, { useEffect, useRef, useState } from 'react';
import { drawBiomechHUD } from '../utils/drawHud';
import ComparePanel from './ComparePanel';
import LiveMetrics from './LiveMetrics';

export default function TvStageHud() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [hudState, setHudState] = useState({
    videoUrl: null,
    profileName: 'Waiting for Presenter Laptop...',
    speed: 1,
    wearableEnabled: false,
    wearable: { hr: 0, gct: 0, power: 0 },
    evalData: null,
    compare: null,
    athlete: '',
  });

  useEffect(() => {
    const channel = new BroadcastChannel('kimbia-ai-sync');
    channel.postMessage({ type: 'TV_READY' });

    channel.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === 'VIDEO_SRC') {
        setHudState((prev) => ({ ...prev, videoUrl: msg.videoUrl }));
      }
      if (msg.type === 'SPEED_CHANGE' && videoRef.current) {
        videoRef.current.playbackRate = msg.playbackRate;
      }
      if (msg.type === 'FRAME_SYNC') {
        const video = videoRef.current;
        const canvas = canvasRef.current;

        if (video && msg.videoUrl) {
          video.playbackRate = msg.speed;
          if (Math.abs(video.currentTime - msg.currentTime) > 0.06) {
            video.currentTime = msg.currentTime;
          }
          if (msg.isPlaying && video.paused) video.play().catch(() => {});
          if (!msg.isPlaying && !video.paused) video.pause();
        }

        if (canvas) {
          if (msg.width && canvas.width !== msg.width) canvas.width = msg.width;
          if (msg.height && canvas.height !== msg.height) canvas.height = msg.height;
          const ctx = canvas.getContext('2d');
          drawBiomechHUD(ctx, canvas.width, canvas.height, msg.landmarks, msg.evalData, !msg.videoUrl);
        }

        setHudState((prev) => ({
          ...prev,
          videoUrl: msg.videoUrl ?? null,
          profileName: msg.profileName,
          speed: msg.speed,
          wearableEnabled: msg.wearableEnabled,
          wearable: msg.wearable,
          evalData: msg.evalData,
          metrics: msg.metrics ?? null,
          compare: msg.compare ?? null,
          athlete: msg.athlete ?? '',
        }));
      }
    };

    return () => channel.close();
  }, []);

  const { evalData, wearableEnabled, wearable, profileName, speed, videoUrl, compare, athlete, metrics } = hudState;
  const constraint = evalData?.constraint;

  return (
    <div className="hud-viewport fullscreen-tv">
      {videoUrl && (
        <video ref={videoRef} src={videoUrl} className="hud-video" muted playsInline loop />
      )}
      <canvas ref={canvasRef} width={1280} height={720} className="hud-canvas" />

      {/* 4-CORNER STAGE HUD */}
      <div className="corner corner-tl">
        <div className="corner-title">1:159 Elite • Stage Feed</div>
        <div><strong>{athlete ? `${athlete} • ` : ''}{profileName}</strong></div>
        <div className="muted">
          Mode: {wearableEnabled ? 'VISION + WEARABLE' : 'ZERO-WEARABLE AI'} • {speed}x
        </div>
      </div>

      {compare ? (
        <div className="corner corner-tr wide">
          <ComparePanel compare={compare} />
          <LiveMetrics metrics={metrics} compact />
        </div>
      ) : (
        metrics && (
          <div className="corner corner-tr">
            <LiveMetrics metrics={metrics} />
          </div>
        )
      )}

      {constraint && (
        <div className={`corner corner-bl constraint-box ${constraint.level}`}>
          <div className="corner-title">Constraint Identifier</div>
          <div><strong>{constraint.title}</strong></div>
          <div className="muted">{constraint.detail}</div>
        </div>
      )}

      <div className="corner corner-br">
        <div className="corner-title">Wearable Telemetry</div>
        {wearableEnabled ? (
          <>
            <div>HR: <strong>{wearable.hr} bpm</strong> • GCT: <strong>{wearable.gct} ms</strong></div>
            <div>Running Power: <strong>{wearable.power} W</strong></div>
          </>
        ) : (
          <div className="muted">Camera-Only Mode (No Wearable Required)</div>
        )}
      </div>
    </div>
  );
}
