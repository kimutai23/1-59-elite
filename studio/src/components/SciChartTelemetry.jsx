import React, { useEffect, useRef } from 'react';
import {
  SciChartSurface,
  SciChartJSLightTheme,
  NumericAxis,
  FastLineRenderableSeries,
  XyDataSeries,
  VerticalLineAnnotation,
  BoxAnnotation,
  NumberRange,
  EAutoRange,
} from 'scichart';

// WASM: loaded from the SciChart CDN by default.
// For offline pitching run `npm run offline:wasm` and set VITE_SCICHART_OFFLINE=true in .env
if (import.meta.env.VITE_SCICHART_OFFLINE === 'true') {
  SciChartSurface.configure({ wasmUrl: '/scichart.wasm' }); // nosimd / wasm64 variants are derived from this path
} else {
  SciChartSurface.useWasmFromCDN();
}
if (import.meta.env.VITE_SCICHART_LICENSE) {
  SciChartSurface.setRuntimeLicenseKey(import.meta.env.VITE_SCICHART_LICENSE);
}

export default function SciChartTelemetry({
  samples, // [{ t, knee, trunk }]
  refSamples, // best-run reference (ghost lines)
  currentTime,
  playbackRate,
  config,
  onSeek,
}) {
  const hostRef = useRef(null);
  const apiRef = useRef(null);
  const samplesRef = useRef(samples);
  samplesRef.current = samples;
  const refSamplesRef = useRef(refSamples);
  refSamplesRef.current = refSamples;
  const timeRef = useRef({ currentTime, playbackRate });
  timeRef.current = { currentTime, playbackRate };

  useEffect(() => {
    let cancelled = false;
    let surface;

    async function mount() {
      const { sciChartSurface, wasmContext } = await SciChartSurface.create(hostRef.current, {
        theme: new SciChartJSLightTheme(),
      });
      if (cancelled) {
        sciChartSurface.delete();
        return;
      }
      surface = sciChartSurface;

      const xAxis = new NumericAxis(wasmContext, {
        axisTitle: 'Video Time (s)',
        visibleRange: new NumberRange(0, 12),
        autoRange: EAutoRange.Never,
      });
      const yAxis = new NumericAxis(wasmContext, {
        axisTitle: 'Joint Angle (°)',
        visibleRange: new NumberRange(0, 190),
        autoRange: EAutoRange.Never,
      });
      sciChartSurface.xAxes.add(xAxis);
      sciChartSurface.yAxes.add(yAxis);

      const kneeSeries = new XyDataSeries(wasmContext, { dataSeriesName: 'Knee Flexion (°)' });
      const trunkSeries = new XyDataSeries(wasmContext, { dataSeriesName: 'Trunk Lean (°)' });

      // Best-run "ghost" lines (dashed) behind the live trial lines
      const ghostKnee = new XyDataSeries(wasmContext, { dataSeriesName: 'Best run knee' });
      const ghostTrunk = new XyDataSeries(wasmContext, { dataSeriesName: 'Best run trunk' });
      sciChartSurface.renderableSeries.add(
        new FastLineRenderableSeries(wasmContext, {
          dataSeries: ghostKnee,
          stroke: 'rgba(255, 103, 2, 0.45)',
          strokeThickness: 2,
          strokeDashArray: [6, 4],
        }),
        new FastLineRenderableSeries(wasmContext, {
          dataSeries: ghostTrunk,
          stroke: 'rgba(43, 47, 53, 0.4)',
          strokeThickness: 2,
          strokeDashArray: [6, 4],
        })
      );

      sciChartSurface.renderableSeries.add(
        new FastLineRenderableSeries(wasmContext, {
          dataSeries: kneeSeries,
          stroke: '#ff6702',
          strokeThickness: 3,
        }),
        new FastLineRenderableSeries(wasmContext, {
          dataSeries: trunkSeries,
          stroke: '#2b2f35',
          strokeThickness: 2.5,
        })
      );

      // Green safe-zone band for knee
      const safeBand = new BoxAnnotation({
        x1: 0,
        x2: 100000,
        y1: config.kneeMin,
        y2: config.kneeMax,
        fill: 'rgba(15, 122, 74, 0.10)',
        strokeThickness: 0,
      });

      // Synced video playhead cursor
      const playhead = new VerticalLineAnnotation({
        x1: 0,
        stroke: '#0f7a4a',
        strokeThickness: 2,
        showLabel: true,
        labelValue: '0.00s',
      });

      sciChartSurface.annotations.add(safeBand, playhead);
      apiRef.current = { sciChartSurface, xAxis, kneeSeries, trunkSeries, ghostKnee, ghostTrunk, playhead, safeBand };

      // Restore data after a remount (e.g. HUD-only toggle)
      const s = samplesRef.current;
      if (s.length) {
        kneeSeries.appendRange(s.map((p) => p.t), s.map((p) => p.knee ?? NaN));
        trunkSeries.appendRange(s.map((p) => p.t), s.map((p) => p.trunk ?? NaN));
      }
      const rs = refSamplesRef.current;
      if (rs?.length) {
        ghostKnee.appendRange(rs.map((p) => p.t), rs.map((p) => p.knee ?? NaN));
        ghostTrunk.appendRange(rs.map((p) => p.t), rs.map((p) => p.trunk ?? NaN));
      }
      const { currentTime: ct } = timeRef.current;
      playhead.x1 = ct;
    }

    mount();
    return () => {
      cancelled = true;
      apiRef.current = null;
      surface?.delete();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Coach slider changes → update safe band
  useEffect(() => {
    if (!apiRef.current) return;
    apiRef.current.safeBand.y1 = config.kneeMin;
    apiRef.current.safeBand.y2 = config.kneeMax;
  }, [config.kneeMin, config.kneeMax]);

  // Push telemetry samples
  useEffect(() => {
    if (!apiRef.current) return;
    const { kneeSeries, trunkSeries } = apiRef.current;
    kneeSeries.clear();
    trunkSeries.clear();
    if (samples.length) {
      kneeSeries.appendRange(samples.map((s) => s.t), samples.map((s) => s.knee ?? NaN));
      trunkSeries.appendRange(samples.map((s) => s.t), samples.map((s) => s.trunk ?? NaN));
    }
  }, [samples]);

  // Best-run ghost lines
  useEffect(() => {
    if (!apiRef.current) return;
    const { ghostKnee, ghostTrunk } = apiRef.current;
    ghostKnee.clear();
    ghostTrunk.clear();
    if (refSamples?.length) {
      ghostKnee.appendRange(refSamples.map((p) => p.t), refSamples.map((p) => p.knee ?? NaN));
      ghostTrunk.appendRange(refSamples.map((p) => p.t), refSamples.map((p) => p.trunk ?? NaN));
    }
  }, [refSamples]);

  // Playhead + slow-motion auto-zoom (< 1.0x)
  useEffect(() => {
    if (!apiRef.current) return;
    const { xAxis, playhead } = apiRef.current;
    playhead.x1 = currentTime;
    playhead.labelValue = `${currentTime.toFixed(2)}s`;

    if (playbackRate < 1) {
      xAxis.visibleRange = new NumberRange(Math.max(0, currentTime - 2), Math.max(4, currentTime + 2));
    } else {
      const end = Math.max(12, currentTime + 2);
      xAxis.visibleRange = new NumberRange(Math.max(0, end - 12), end);
    }
  }, [currentTime, playbackRate]);

  // Click-to-seek: map the click to chart time using the plot area (excludes the Y axis strip)
  const handleChartClick = (e) => {
    if (!apiRef.current || !onSeek) return;
    const { xAxis, sciChartSurface } = apiRef.current;
    const rect = hostRef.current.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const view = sciChartSurface.seriesViewRect; // plot area in DIPs
    const left = view?.left ?? 0;
    const width = view?.width || rect.width;
    const ratio = Math.min(1, Math.max(0, (px - left) / width));
    const r = xAxis.visibleRange;
    const t = r.min + ratio * (r.max - r.min);
    if (Number.isFinite(t)) onSeek(Math.max(0, t));
  };

  return (
    <div>
      <div
        ref={hostRef}
        className="scichart-wrap"
        onClick={handleChartClick}
        title="Click anywhere on chart to scrub video frame"
      />
      <div className="legend">
        <span>
          <span style={{ color: '#ff6702' }}>━</span> Knee flexion (°) &nbsp;
          <span style={{ color: '#2b2f35' }}>━</span> Trunk lean (°) &nbsp;
          <span style={{ color: '#0f7a4a' }}>■</span> Safe target band &nbsp;
          <span className="muted">┄ Best run (ghost)</span>
        </span>
        <span className="muted">
          {playbackRate < 1 ? 'Slow-Mo Precision Zoom Active' : 'Click chart to seek'}
        </span>
      </div>
    </div>
  );
}
