/**
 * Google Earth / Earth Studio / マップ連携
 *  - 座標から Google Earth Web を3D俯瞰カメラで起動
 *  - Earth Studio 用 KML 書き出し（Earth Studio の「Import > 3D Tracking / KML」で読み込み可）
 *  - Earth Studio でレンダリングした動画（Drive/YouTube）の埋め込み、.esp プロジェクトのリンク
 *  - Googleマップでのルート確認（単発／当日の予約を順番に巡るルート）
 */
const Earth = {
  STUDIO_URL: 'https://earth.google.com/studio/',

  hasCoord(r) { return r && r.lat !== '' && r.lng !== '' && !isNaN(parseFloat(r.lat)) && !isNaN(parseFloat(r.lng)); },

  /** Google Earth Web：高度300m・距離1200m・傾き65°の空撮風視点 */
  earthUrl(r) {
    const lat = parseFloat(r.lat), lng = parseFloat(r.lng);
    return `https://earth.google.com/web/@${lat},${lng},300a,1200d,35y,0h,65t,0r`;
  },

  mapsUrl(r) {
    const q = this.hasCoord(r) ? `${r.lat},${r.lng}` : (r.address || r.place || '');
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  },

  /** 3D表示（Googleマップの航空写真3D） */
  maps3dUrl(r) {
    if (!this.hasCoord(r)) return this.mapsUrl(r);
    return `https://www.google.com/maps/@${r.lat},${r.lng},500a,35y,0h,60t/data=!3m1!1e3`;
  },

  dirUrl(r) {
    const d = this.hasCoord(r) ? `${r.lat},${r.lng}` : (r.address || r.place || '');
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(d)}`;
  },

  /** 同日の複数予約を時刻順に巡るルート */
  dayRouteUrl(items) {
    const pts = items.map(r => this.hasCoord(r) ? `${r.lat},${r.lng}` : (r.address || r.place)).filter(Boolean);
    if (!pts.length) return null;
    const dest = pts[pts.length - 1];
    const way = pts.slice(0, -1).slice(0, 9).join('|');
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}${way ? '&waypoints=' + encodeURIComponent(way) : ''}`;
  },

  /** Drive / YouTube リンク → 埋め込みURL */
  embedUrl(url) {
    if (!url) return null;
    let m = url.match(/drive\.google\.com\/file\/d\/([\w-]+)/) || url.match(/drive\.google\.com\/(?:open|uc)\?(?:.*&)?id=([\w-]+)/);
    if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
    m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/);
    if (m) return `https://www.youtube.com/embed/${m[1]}`;
    if (/\.(mp4|webm)(\?|$)/i.test(url)) return url;
    return null;
  },

  kml(r) {
    const x = s => String(s || '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
    const lat = parseFloat(r.lat), lng = parseFloat(r.lng);
    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>${x(r.title)}</name>
  <Placemark>
    <name>${x(r.place || r.title)}</name>
    <description>${x([r.startAt, r.address, r.reservationNo && ('予約番号 ' + r.reservationNo)].filter(Boolean).join(' / '))}</description>
    <LookAt><longitude>${lng}</longitude><latitude>${lat}</latitude><altitude>0</altitude><heading>0</heading><tilt>65</tilt><range>1200</range><altitudeMode>relativeToGround</altitudeMode></LookAt>
    <Point><coordinates>${lng},${lat},0</coordinates></Point>
  </Placemark>
</Document>
</kml>`;
  },

  downloadKml(r) {
    const blob = new Blob([this.kml(r)], { type: 'application/vnd.google-earth.kml+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(r.title || 'reservation').replace(/[\\/:*?"<>|]/g, '_')}.kml`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
};
