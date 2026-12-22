"use client";
import { useState } from "react";

/**
 * D-27: the OpenStreetMap frame is a third party, so nothing is requested from it until the
 * visitor asks. Before that, only the address and a button are shown.
 */
export function MapEmbed({ lat, lng, label }: { lat: number; lng: number; label: string }) {
  const [shown, setShown] = useState(false);
  if (shown)
    return (
      <iframe
        className="map"
        title={`Map showing ${label}`}
        referrerPolicy="no-referrer"
        src={`https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.01},${lat - 0.006},${lng + 0.01},${lat + 0.006}&layer=mapnik&marker=${lat},${lng}`}
      />
    );
  return (
    <div className="map map-gate">
      <p>The map is provided by OpenStreetMap and loads from their site.</p>
      <button type="button" className="btn btn-ghost" onClick={() => setShown(true)}>
        Show map
      </button>
    </div>
  );
}
