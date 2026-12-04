(() => {
  "use strict";

  const config = window.AC_TRANSIT_CONFIG || {};
  const map = L.map("map").setView([37.75, -122.20], 11);

  // Multiple basemaps. The selector changes only the map imagery;
  // bus markers and live vehicle data remain on the same Leaflet map.
  const baseLayers = {
    "carto-voyager": L.tileLayer(
      "https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
      {
        maxZoom: 20,
        attribution: '&copy; OpenStreetMap contributors &copy; <a href="https://carto.com/">CARTO</a>'
      }
    ),
    "esri-street": L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
        attribution: 'Tiles &copy; <a href="https://www.esri.com/">Esri</a> and its licensors'
      }
    ),
    "carto-positron": L.tileLayer(
      "https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png",
      {
        maxZoom: 20,
        attribution: '&copy; OpenStreetMap contributors &copy; <a href="https://carto.com/">CARTO</a>'
      }
    )
  };

  let activeBaseLayer = baseLayers["esri-street"];
  activeBaseLayer.addTo(map);

  const mapStyleSelect = document.getElementById("mapStyle");
  if (mapStyleSelect) {
    mapStyleSelect.addEventListener("change", () => {
      const nextLayer = baseLayers[mapStyleSelect.value];
      if (!nextLayer || nextLayer === activeBaseLayer) return;
      map.removeLayer(activeBaseLayer);
      activeBaseLayer = nextLayer;
      activeBaseLayer.addTo(map);
    });
  }

  const markerById = new Map();
  let latestVehicles = [];
  let refreshTimer = null;
  let selectedRoutes = null;
  let availableRoutes = [];

  const $ = id => document.getElementById(id);
  const routeColors = ["#1565c0", "#e53935", "#00897b", "#8e24aa",
    "#ef6c00", "#3949ab", "#00838f", "#6d4c41"];

  function routeColor(route) {
    let hash = 0;
    for (const char of String(route)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return routeColors[hash % routeColors.length];
  }

  function firstDefined(obj, keys) {
    for (const key of keys) if (obj && obj[key] !== undefined && obj[key] !== null) return obj[key];
    return undefined;
  }

function normalizeVehicles(payload) {
    if (Array.isArray(payload)) return payload;

    // AC Transit BusTime API response format
    const busTimeResponse = payload && payload["bustime-response"];

    if (busTimeResponse && Array.isArray(busTimeResponse.vehicle)) {
        return busTimeResponse.vehicle;
    }

    // Other possible API response formats
    const candidate = firstDefined(payload, [
        "vehicle",
        "vehicles",
        "Vehicle",
        "Vehicles",
        "data",
        "Data"
    ]);

    if (Array.isArray(candidate)) return candidate;

    if (payload && payload.entity && Array.isArray(payload.entity)) {
        return payload.entity.map(item => item.vehicle || item);
    }

    return [];
}
  function normalizeVehicle(raw) {
    const position = raw.position || raw.Position || raw;
    const lat = Number(firstDefined(position, ["lat", "latitude", "Latitude"]));
    const lon = Number(firstDefined(position, ["lon", "lng", "longitude", "Longitude"]));
    const id = firstDefined(raw, ["vid", "VehicleId", "vehicleId", "id", "Id"]);
    const route = firstDefined(raw, ["rt", "Route", "route", "routeId"]) ?? "Unknown";
    const direction = firstDefined(raw, ["des", "Direction", "direction", "destination"]) ?? "Unknown";
    return { id: id == null ? "" : String(id), route: String(route), direction: String(direction), lat, lon };
  }

  function setStatus(text) { $("status").textContent = text; }

  function buildUrl(callbackName) {
    const url = new URL(config.vehicleEndpoint);
    url.searchParams.set(config.apiKeyParameter || "token", config.apiKey || "");
    url.searchParams.set(config.callbackParameter || "callback", callbackName);
    Object.entries(config.extraQuery || {}).forEach(([key, value]) => url.searchParams.set(key, value));
    return url.toString();
  }

  function fetchJsonp() {
    return new Promise((resolve, reject) => {
      const callbackName = "__acTransitCallback_" + Date.now() + "_" + Math.floor(Math.random() * 100000);
      const script = document.createElement("script");
      let settled = false;
      const timeout = setTimeout(() => finish(new Error("API request timed out")), 12000);

      function finish(error, data) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        delete window[callbackName];
        script.remove();
        error ? reject(error) : resolve(data);
      }

      window[callbackName] = data => finish(null, data);
      script.onerror = () => finish(new Error("Could not load the AC Transit API. Check endpoint, key, and JSONP support."));
      script.src = buildUrl(callbackName);
      document.head.appendChild(script);
    });
  }


  
function renderRouteOptions(vehicles) {
    const oldContainer = $("routeFilter");
    let container = oldContainer;

    // Convert the existing dropdown into a checkbox container.
    if (container.tagName === "SELECT") {
        container = document.createElement("div");
        container.id = "routeFilter";
        oldContainer.replaceWith(container);
    }

    container.style.display = "flex";
    container.style.flexWrap = "wrap";
    container.style.gap = "10px";
    container.style.alignItems = "center";

    availableRoutes = [...new Set(vehicles.map(v => v.route))]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    // Preserve selections during automatic refreshes.
    if (selectedRoutes !== null) {
        selectedRoutes = new Set(
            [...selectedRoutes].filter(route => availableRoutes.includes(route))
        );

        if (selectedRoutes.size === availableRoutes.length) {
            selectedRoutes = null;
        }
    }

    container.innerHTML = "";

    // All routes checkbox
    const allLabel = document.createElement("label");
    const allCheckbox = document.createElement("input");

    allCheckbox.type = "checkbox";
    allCheckbox.checked = selectedRoutes === null;

    allCheckbox.addEventListener("change", () => {
        selectedRoutes = allCheckbox.checked ? null : new Set();
        renderRouteOptions(latestVehicles);
        renderMap();
    });

    allLabel.append(allCheckbox, document.createTextNode(" All routes"));
    container.appendChild(allLabel);

    // Individual route checkboxes
    availableRoutes.forEach(route => {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");

        checkbox.type = "checkbox";
        checkbox.value = route;
        checkbox.checked =
            selectedRoutes === null || selectedRoutes.has(route);

        checkbox.addEventListener("change", () => {
            if (selectedRoutes === null) {
                selectedRoutes = new Set(availableRoutes);
            }

            if (checkbox.checked) {
                selectedRoutes.add(route);
            } else {
                selectedRoutes.delete(route);
            }

            if (selectedRoutes.size === availableRoutes.length) {
                selectedRoutes = null;
            }

            renderRouteOptions(latestVehicles);
            renderMap();
        });

        label.append(
            checkbox,
            document.createTextNode(" Route " + route)
        );

        container.appendChild(label);
    });
}
function renderMap() {
    const visibleIds = new Set();
    latestVehicles.forEach(vehicle => {
      if (!vehicle.id || !Number.isFinite(vehicle.lat) || !Number.isFinite(vehicle.lon) ||
          vehicle.lat < -90 || vehicle.lat > 90 || vehicle.lon < -180 || vehicle.lon > 180) return;
      if (selectedRoutes !== null && !selectedRoutes.has(vehicle.route)) return;

      visibleIds.add(vehicle.id);
      const color = routeColor(vehicle.route);
      const popup = `<strong>Bus ${escapeHtml(vehicle.id)}</strong><br>` +
        `Route: ${escapeHtml(vehicle.route)}<br>Direction: ${escapeHtml(vehicle.direction)}`;

      if (markerById.has(vehicle.id)) {
        const marker = markerById.get(vehicle.id);
        marker.setLatLng([vehicle.lat, vehicle.lon]);
        marker.setStyle({ color, fillColor: color });
        marker.setPopupContent(popup);
      } else {
        const marker = L.circleMarker([vehicle.lat, vehicle.lon], {
          radius: 7, color, fillColor: color, fillOpacity: 0.92, weight: 2
        }).addTo(map).bindPopup(popup);
        markerById.set(vehicle.id, marker);
      }
    });

    for (const [id, marker] of markerById.entries()) {
      if (!visibleIds.has(id)) {
        map.removeLayer(marker);
        markerById.delete(id);
      }
    }
    $("count").textContent = String(latestVehicles.length);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  async function refresh() {
    setStatus("Updating…");
    try {
      const payload = await fetchJsonp();
      latestVehicles = normalizeVehicles(payload).map(normalizeVehicle);
      renderRouteOptions(latestVehicles);
      renderMap();
      $("updated").textContent = new Date().toLocaleTimeString();
      $("message").textContent = latestVehicles.length
        ? `Received ${latestVehicles.length} vehicle records.`
        : "The API responded, but no vehicle records were recognized. Inspect the response format in the browser console and update the field mapping in js/app.js.";
      setStatus("Connected");
    } catch (error) {
      console.error(error);
      setStatus("Connection error");
      $("message").textContent = error.message + " See README.md for setup and troubleshooting.";
    }
  }

  
  $("refreshButton").addEventListener("click", refresh);

  refresh();
  const seconds = Math.max(5, Number(config.refreshSeconds) || 15);
  refreshTimer = setInterval(refresh, seconds * 1000);
})();





