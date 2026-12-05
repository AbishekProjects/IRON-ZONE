import { useEffect, useRef } from 'react';
import { getMapData, PLAYABLE_RADIUS } from '../shared/mapData';
import { SQUAD_COLORS } from '../shared/squadUtils';
import type { AirdropState, HudTeammate, MapId, ZoneState } from '../shared/types';

interface MinimapCanvasProps {
  size: number;
  mapId: MapId;
  playerX: number;
  playerZ: number;
  yawDeg: number;
  zone: ZoneState;
  airdrop: AirdropState | null;
  teammates?: HudTeammate[];
  fullMap?: boolean;
}

export function MinimapCanvas({
  size,
  mapId,
  playerX,
  playerZ,
  yawDeg,
  zone,
  airdrop,
  teammates = [],
  fullMap = false,
}: MinimapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const map = getMapData(mapId);
    const atmo = map.atmosphere;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const worldSpan = PLAYABLE_RADIUS * 2.35;
    const toScreen = (wx: number, wz: number) => ({
      x: ((wx + worldSpan * 0.5) / worldSpan) * size,
      y: ((wz + worldSpan * 0.5) / worldSpan) * size,
    });
    const scale = size / worldSpan;

    // 1. Surrounding sea backdrop
    ctx.fillStyle = atmo.minimapWaterHex;
    ctx.fillRect(0, 0, size, size);

    // 2. Island landmass silhouette
    const center = toScreen(0, 0);
    ctx.beginPath();
    ctx.arc(center.x, center.y, PLAYABLE_RADIUS * scale, 0, Math.PI * 2);
    ctx.fillStyle = atmo.minimapLandHex;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = atmo.minimapCoastHex;
    ctx.stroke();

    // Biome-specific elevation & natural features
    if (mapId === 'erangel') {
      const h1 = toScreen(0, -48);
      ctx.beginPath();
      ctx.arc(h1.x, h1.y, 26 * scale, 0, Math.PI * 2);
      ctx.fillStyle = atmo.minimapHillHex;
      ctx.fill();

      const h2 = toScreen(-46, 44);
      ctx.beginPath();
      ctx.arc(h2.x, h2.y, 22 * scale, 0, Math.PI * 2);
      ctx.fillStyle = atmo.minimapHillHex;
      ctx.fill();
    } else if (mapId === 'miramar') {
      const m1 = toScreen(0, -44);
      ctx.beginPath();
      ctx.arc(m1.x, m1.y, 25 * scale, 0, Math.PI * 2);
      ctx.fillStyle = atmo.minimapHillHex;
      ctx.fill();

      const m2 = toScreen(-56, -18);
      ctx.beginPath();
      ctx.arc(m2.x, m2.y, 19 * scale, 0, Math.PI * 2);
      ctx.fillStyle = atmo.minimapHillHex;
      ctx.fill();
    } else if (mapId === 'vikendi') {
      const v1 = toScreen(0, -50);
      ctx.beginPath();
      ctx.arc(v1.x, v1.y, 27 * scale, 0, Math.PI * 2);
      ctx.fillStyle = atmo.minimapHillHex;
      ctx.fill();

      // Central frozen glacial lake
      const lake = toScreen(-12, 4);
      ctx.beginPath();
      ctx.arc(lake.x, lake.y, 20.5 * scale, 0, Math.PI * 2);
      ctx.fillStyle = '#9ecae6';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#d9ecf7';
      ctx.stroke();
    }

    // 3. Tactical Grid Lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    const gridSteps = 6;
    for (let i = 1; i < gridSteps; i++) {
      const p = (i / gridSteps) * size;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // 4. Map Roads
    ctx.strokeStyle = mapId === 'miramar' ? '#b89668' : mapId === 'vikendi' ? '#5e6b73' : '#6f736d';
    for (const r of map.roads) {
      ctx.lineWidth = Math.max(2, r.width * scale);
      const sPt = r.isNorthSouth ? toScreen(r.fixedCoord, r.start) : toScreen(r.start, r.fixedCoord);
      const ePt = r.isNorthSouth ? toScreen(r.fixedCoord, r.end) : toScreen(r.end, r.fixedCoord);
      ctx.beginPath();
      ctx.moveTo(sPt.x, sPt.y);
      ctx.lineTo(ePt.x, ePt.y);
      ctx.stroke();
    }

    // 5. Buildings & Cover Footprints
    for (const s of map.structures) {
      const pos = toScreen(s.x, s.z);
      const w = Math.max(2.5, s.width * scale);
      const h = Math.max(2.5, s.depth * scale);
      ctx.fillStyle =
        s.kind === 'radio_tower' || s.kind === 'oil_derrick' || s.kind === 'cosmodrome_tower'
          ? '#e0533c'
          : s.kind === 'warehouse' || s.kind === 'house'
            ? '#f0ebe0'
            : '#9ea69c';
      ctx.fillRect(pos.x - w * 0.5, pos.y - h * 0.5, w, h);
    }

    // 6. Landmark Names
    ctx.font = fullMap
      ? '600 11px "Barlow Condensed", sans-serif'
      : '600 8px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = mapId === 'vikendi' ? '#0f1820' : 'rgba(244, 246, 238, 0.9)';
    for (let i = 0; i < map.landmarks.length; i++) {
      const lm = map.landmarks[i];
      if (!fullMap && i === 3) continue;
      const p = toScreen(lm.x, lm.z);
      ctx.fillText(lm.name, p.x, p.y - 6);
    }

    // 7. Next Safe Zone (White Ring)
    const nextC = toScreen(zone.nextCenterX, zone.nextCenterZ);
    ctx.beginPath();
    ctx.arc(nextC.x, nextC.y, Math.max(2, zone.nextRadius * scale), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = fullMap ? 2 : 1.5;
    ctx.stroke();

    // 8. Current Blue Zone (Electric Blue Ring)
    const currC = toScreen(zone.currentCenterX, zone.currentCenterZ);
    ctx.beginPath();
    ctx.arc(currC.x, currC.y, Math.max(2, zone.currentRadius * scale), 0, Math.PI * 2);
    ctx.strokeStyle = '#3898ff';
    ctx.lineWidth = fullMap ? 2.5 : 2;
    ctx.stroke();

    // 9. Airdrop Marker
    if (airdrop && !airdrop.looted) {
      const ap = toScreen(airdrop.x, airdrop.z);
      ctx.fillStyle = '#e53935';
      ctx.fillRect(ap.x - 4, ap.y - 4, 8, 8);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(ap.x - 4, ap.y - 4, 8, 8);
    }

    // 9b. Live Teammate Squad Markers
    for (const mate of teammates) {
      const tp = toScreen(mate.x, mate.z);
      const color = SQUAD_COLORS[mate.colorIndex % SQUAD_COLORS.length];
      if (mate.alive) {
        ctx.beginPath();
        ctx.arc(tp.x, tp.y, fullMap ? 5.5 : 4, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#0e1310';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        if (fullMap) {
          ctx.font = '700 10px "IBM Plex Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillStyle = color;
          ctx.fillText(mate.name.slice(0, 10), tp.x, tp.y - 9);
        }
      } else {
        // Eliminated squadmate X marker
        ctx.strokeStyle = 'rgba(200, 206, 198, 0.65)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(tp.x - 3.5, tp.y - 3.5);
        ctx.lineTo(tp.x + 3.5, tp.y + 3.5);
        ctx.moveTo(tp.x + 3.5, tp.y - 3.5);
        ctx.lineTo(tp.x - 3.5, tp.y + 3.5);
        ctx.stroke();
      }
    }

    // 10. Local Player Directional Chevron
    const pp = toScreen(playerX, playerZ);
    const rad = (yawDeg * Math.PI) / 180;
    ctx.save();
    ctx.translate(pp.x, pp.y);
    ctx.rotate(rad);

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, fullMap ? 22 : 14, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fillStyle = 'rgba(245, 194, 66, 0.28)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.8, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-4.8, 5);
    ctx.closePath();
    ctx.fillStyle = '#f5c242';
    ctx.fill();
    ctx.strokeStyle = '#111612';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }, [size, mapId, playerX, playerZ, yawDeg, zone, airdrop, teammates, fullMap]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      className="block rounded-sm"
      aria-label="Tactical Battleground Map"
    />
  );
}
