
(() => {
  "use strict";

  // ==================================================
  // CONFIGURATION
  // ==================================================

  const config = window.AC_TRANSIT_CONFIG || {};
  const $ = id => document.getElementById(id);

  const refreshSeconds = Math.max(5, Number(config.refreshSeconds) || 15);

  const availableRoutes = [
    "1T", "6", "9", "12", "14", "18", "27", "30",
    "36", "40", "51A", "51B", "52", "54", "57",
    "62", "72", "72M", "73", "76", "88", "200",
    "211", "239", "800", "801", "805", "840",
    "851", "F"
  ];

  // Route 6 is the only default selection.
  let selectedRoutes = new Set(["6"]);
  let activeTab = "buses";

  const routeColors = [
    "#1565c0", "#e53935", "#00897b", "#8e24aa",
    "#ef6c00", "#3949ab", "#00838f", "#6d4c41",
    "#7cb342", "#d81b60"
  ];

  function routeColor(route) {
    let hash = 0;

    for (const char of String(route)) {
      hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    }

    return routeColors[hash % routeColors.length];
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function isRouteSelected(route) {
    return selectedRoutes === null || selectedRoutes.has(String(route));
  }

  // ==================================================
  // MAP SETUP
  // ==================================================

  const map = L.map("map").setView([37.75, -122.20], 11);

  const baseLayers = {
    "esri-street": L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
        attribution: "Tiles &copy; Esri and its licensors"
      }
    ),

    "carto-voyager": L.tileLayer(
      "https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
      {
        maxZoom: 20,
        attribution: "&copy; OpenStreetMap contributors &copy; CARTO"
      }
    ),

    "carto-positron": L.tileLayer(
      "https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png",
      {
        maxZoom: 20,
        attribution: "&copy; OpenStreetMap contributors &copy; CARTO"
      }
    )
  };

  let activeBaseLayer = baseLayers["esri-street"];
  activeBaseLayer.addTo(map);

  $("mapStyle").addEventListener("change", () => {
    const nextLayer = baseLayers[$("mapStyle").value];

    if (!nextLayer || nextLayer === activeBaseLayer) return;

    map.removeLayer(activeBaseLayer);
    activeBaseLayer = nextLayer;
    activeBaseLayer.addTo(map);
  });

  // ==================================================
  // STATE
  // ==================================================

  let latestVehicles = [];
  let refreshTimer = null;
  let refreshInProgress = false;

  const markerById = new Map();

  // Route geometry is cached after its first download.
  const routeGeometryLayers = new Map();
  const routeLoading = new Map();

  // ==================================================
  // STATUS
  // ==================================================

  function setStatus(message, error = false) {
    $("status").textContent = message;
    $("status").style.color = error ? "#b42318" : "";
  }

  function setMessage(message) {
    $("message").textContent = message;
  }

  // ==================================================
  // JSONP API REQUEST
  // ==================================================

  function buildUrl(endpoint, callbackName, params = {}) {
    const url = new URL(endpoint);

    url.searchParams.set(
      config.apiKeyParameter || "token",
      config.apiKey || ""
    );

    url.searchParams.set(
      config.callbackParameter || "callback",
      callbackName
    );

    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });

    return url.toString();
  }

  function fetchJsonp(endpoint, params = {}) {
    return new Promise((resolve, reject) => {
      const callbackName =
        "__acTransit_" + Date.now() + "_" +
        Math.floor(Math.random() * 1000000);

      const script = document.createElement("script");

      let settled = false;

      const timeout = setTimeout(() => {
        finish(new Error("AC Transit API request timed out."));
      }, 15000);

      function finish(error, data) {
        if (settled) return;

        settled = true;

        clearTimeout(timeout);
        delete window[callbackName];
        script.remove();

        if (error) {
          reject(error);
        } else {
          resolve(data);
        }
      }

      window[callbackName] = data => {
        finish(null, data);
      };

      script.onerror = () => {
        finish(
          new Error(
            "Could not connect to the AC Transit API. Check the API key and endpoint."
          )
        );
      };

      script.src = buildUrl(endpoint, callbackName, params);

      document.head.appendChild(script);
    });
  }

  function getVehicleEndpoint() {
    if (!config.vehicleEndpoint) {
      throw new Error("Vehicle API endpoint is missing in config.js.");
    }

    return config.vehicleEndpoint;
  }

  function getPatternEndpoint() {
    const url = new URL(getVehicleEndpoint());

    url.pathname = url.pathname.replace(/\/vehicle\/?$/, "/pattern");

    if (!url.pathname.endsWith("/pattern")) {
      throw new Error(
        "Could not determine pattern endpoint from vehicleEndpoint."
      );
    }

    return url.toString();
  }

  // ==================================================
  // VEHICLE DATA NORMALIZATION
  // ==================================================

  function normalizeVehicles(payload) {
    if (Array.isArray(payload)) return payload;

    const root = payload?.["bustime-response"] ?? payload;

    const possibleLists = [
      root?.vehicle,
      root?.vehicles,
      root?.Vehicle,
      root?.Vehicles,
      root?.data,
      root?.Data
    ];

    for (const list of possibleLists) {
      if (Array.isArray(list)) return list;
    }

    return [];
  }

  function normalizeVehicle(raw) {
    const position = raw.position || raw.Position || raw;

    const id =
      raw.vid ??
      raw.VehicleId ??
      raw.vehicleId ??
      raw.id ??
      raw.Id;

    const route =
      raw.rt ??
      raw.Route ??
      raw.route ??
      raw.routeId ??
      "Unknown";

    const lat = Number(
      position.lat ??
      position.latitude ??
      position.Latitude
    );

    const lon = Number(
      position.lon ??
      position.lng ??
      position.longitude ??
      position.Longitude
    );

    const heading = Number(
      raw.hdg ??
      raw.Heading ??
      raw.heading
    );

    const direction =
      raw.des ??
      raw.Direction ??
      raw.direction ??
      raw.destination ??
      "";

    const destination =
      raw.des ??
      raw.Destination ??
      raw.destination ??
      "";

    const reported =
      raw.tmstmp ??
      raw.TimeLastReported ??
      raw.timeLastReported ??
      "";

    return {
      id: id == null ? "" : String(id),
      route: String(route),
      lat,
      lon,
      heading,
      direction: String(direction),
      destination: String(destination),
      reported: String(reported)
    };
  }

  // ==================================================
  // ROUTE FILTERS
  // ==================================================

  function renderRouteOptions() {
    const container = $("routeFilter");

    container.innerHTML = "";

    container.style.display = "flex";
    container.style.flexWrap = "wrap";
    container.style.gap = "10px";
    container.style.alignItems = "center";

    // All routes checkbox.
    const allLabel = document.createElement("label");
    const allCheckbox = document.createElement("input");

    allCheckbox.type = "checkbox";
    allCheckbox.checked = selectedRoutes === null;

    allCheckbox.addEventListener("change", () => {
      selectedRoutes = allCheckbox.checked
        ? null
        : new Set();

      renderRouteOptions();
      renderCurrentTab();
    });

    allLabel.append(
      allCheckbox,
      document.createTextNode(" All routes")
    );

    container.appendChild(allLabel);

    // Individual route checkboxes.
    availableRoutes.forEach(route => {
      const label = document.createElement("label");
      const checkbox = document.createElement("input");

      checkbox.type = "checkbox";
      checkbox.value = route;
      checkbox.checked = isRouteSelected(route);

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

        renderRouteOptions();
        renderCurrentTab();
      });

      label.append(
        checkbox,
        document.createTextNode(" Route " + route)
      );

      container.appendChild(label);
    });
  }

  // ==================================================
  // BUS MARKERS
  // ==================================================

  function vehiclePopup(vehicle) {
    return `
      <strong>Bus ${escapeHtml(vehicle.id)}</strong><br>
      Route: ${escapeHtml(vehicle.route)}<br>
      ${vehicle.destination
        ? "Destination: " + escapeHtml(vehicle.destination) + "<br>"
        : ""}
      ${Number.isFinite(vehicle.heading)
        ? "Heading: " + vehicle.heading + "&deg;<br>"
        : ""}
      ${vehicle.reported
        ? "Reported: " + escapeHtml(vehicle.reported)
        : ""}
    `;
  }

  function removeBusMarkers() {
    for (const marker of markerById.values()) {
      map.removeLayer(marker);
    }

    markerById.clear();
  }

  function renderBuses() {
    // Remove route lines when displaying buses.
    for (const layer of routeGeometryLayers.values()) {
      if (map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
    }

    const visibleIds = new Set();

    const shownVehicles = latestVehicles.filter(vehicle => {
      return isRouteSelected(vehicle.route) &&
        vehicle.id &&
        Number.isFinite(vehicle.lat) &&
        Number.isFinite(vehicle.lon) &&
        vehicle.lat >= -90 &&
        vehicle.lat <= 90 &&
        vehicle.lon >= -180 &&
        vehicle.lon <= 180 &&
        vehicle.lat !== 0 &&
        vehicle.lon !== 0;
    });

    shownVehicles.forEach(vehicle => {
      const id = String(vehicle.id);
      const color = routeColor(vehicle.route);

      visibleIds.add(id);

      const popup = vehiclePopup(vehicle);

      const icon = L.divIcon({
        html: `
          <div style="
            width:27px;
            height:27px;
            border-radius:50%;
            background:${color};
            border:2px solid white;
            box-shadow:0 1px 5px #3338;
            color:white;
            font:bold 13px system-ui;
            display:flex;
            align-items:center;
            justify-content:center;
            transform:rotate(${Number.isFinite(vehicle.heading)
              ? vehicle.heading
              : 0}deg);
          ">▲</div>
        `,
        className: "",
        iconSize: [27, 27],
        iconAnchor: [13, 13]
      });

      if (markerById.has(id)) {
        const marker = markerById.get(id);

        marker.setLatLng([vehicle.lat, vehicle.lon]);
        marker.setIcon(icon);
        marker.setPopupContent(popup);
      } else {
        const marker = L.marker(
          [vehicle.lat, vehicle.lon],
          { icon }
        ).addTo(map).bindPopup(popup);

        markerById.set(id, marker);
      }
    });

    // Remove markers for buses no longer visible.
    for (const [id, marker] of markerById.entries()) {
      if (!visibleIds.has(id)) {
        map.removeLayer(marker);
        markerById.delete(id);
      }
    }

    $("count").textContent = String(shownVehicles.length);

    return shownVehicles.length;
  }

  // ==================================================
  // ROUTE GEOMETRY
  // ==================================================

  function normalizePatterns(payload) {
    const root = payload?.["bustime-response"] ?? payload;

    if (Array.isArray(root?.ptr)) {
      return root.ptr;
    }

    if (Array.isArray(root?.pattern)) {
      return root.pattern;
    }

    if (Array.isArray(root?.patterns)) {
      return root.patterns;
    }

    return [];
  }

  function normalizePatternPoint(point) {
    const lat = Number(
      point.lat ??
      point.latitude ??
      point.Latitude
    );

    const lon = Number(
      point.lon ??
      point.lng ??
      point.longitude ??
      point.Longitude
    );

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return null;
    }

    return {
      lat,
      lon,
      stopId: point.stpid ?? point.stopId ?? "",
      stopName: point.stpnm ?? point.stopName ?? "",
      type: point.typ ?? point.type ?? ""
    };
  }

  function createRouteLayer(route, patterns) {
    const group = L.layerGroup();
    const color = routeColor(route);

    let validPoints = 0;
    const stopLocations = new Map();

    patterns.forEach(pattern => {
      const rawPoints = pattern.pt || pattern.points || [];

      if (!Array.isArray(rawPoints)) return;

      const points = rawPoints
        .map(normalizePatternPoint)
        .filter(Boolean);

      if (points.length < 2) return;

      validPoints += points.length;

      const coordinates = points.map(point => [
        point.lat,
        point.lon
      ]);

      L.polyline(coordinates, {
        color,
        weight: 5,
        opacity: 0.85,
        lineCap: "round",
        lineJoin: "round"
      }).addTo(group);

      points.forEach(point => {
        if (!point.stopId && !point.stopName) return;

        const key = point.stopId ||
          `${point.lat},${point.lon}`;

        if (!stopLocations.has(key)) {
          stopLocations.set(key, point);
        }
      });
    });

    // Add stop markers.
    stopLocations.forEach(stop => {
      const marker = L.circleMarker(
        [stop.lat, stop.lon],
        {
          radius: 4,
          color: "#222",
          weight: 1,
          fillColor: "#fff",
          fillOpacity: 1
        }
      );

      const popup = `
        <strong>Route ${escapeHtml(route)}</strong><br>
        ${stop.stopName
          ? escapeHtml(stop.stopName) + "<br>"
          : ""}
        ${stop.stopId
          ? "Stop ID: " + escapeHtml(stop.stopId)
          : ""}
      `;

      marker.bindPopup(popup);
      marker.addTo(group);
    });

    return {
      layer: group,
      pointCount: validPoints,
      stopCount: stopLocations.size
    };
  }

  async function loadRouteGeometry(route) {
    if (routeGeometryLayers.has(route)) {
      return routeGeometryLayers.get(route);
    }

    if (routeLoading.has(route)) {
      return routeLoading.get(route);
    }

    const request = (async () => {
      const payload = await fetchJsonp(
        getPatternEndpoint(),
        { rt: route }
      );

      const patterns = normalizePatterns(payload);

      const result = createRouteLayer(route, patterns);

      routeGeometryLayers.set(route, result.layer);

      return {
        layer: result.layer,
        pointCount: result.pointCount,
        stopCount: result.stopCount
      };
    })();

    routeLoading.set(route, request);

    try {
      return await request;
    } finally {
      routeLoading.delete(route);
    }
  }

  // ==================================================
  // DISPLAY ROUTE LINES
  // ==================================================

  async function updateRouteLayers() {
    // Hide all lines if the user is on the Buses tab.
    if (activeTab !== "lines") {
      for (const layer of routeGeometryLayers.values()) {
        if (map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      }

      return;
    }

    // Hide routes that are no longer selected.
    for (const [route, layer] of routeGeometryLayers.entries()) {
      if (!isRouteSelected(route) && map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
    }

    const routesToLoad = availableRoutes.filter(route =>
      isRouteSelected(route)
    );

    setMessage(
      routesToLoad.length
        ? "Loading selected bus routes and stops..."
        : "Select a route to display its bus line."
    );

    let loadedCount = 0;
    let failedCount = 0;
    let totalStops = 0;

    // Load routes concurrently.
    await Promise.all(
      routesToLoad.map(async route => {
        try {
          const result = await loadRouteGeometry(route);

          // The user may have changed tabs or selections
          // while the API request was running.
          if (
            activeTab === "lines" &&
            isRouteSelected(route)
          ) {
            result.layer.addTo(map);
            loadedCount++;
            totalStops += result.stopCount;
          }
        } catch (error) {
          console.error("Route geometry error:", route, error);
          failedCount++;
        }
      })
    );

    if (activeTab !== "lines") return;

    if (routesToLoad.length === 0) {
      setMessage("Select a route to display its bus line.");
    } else if (failedCount > 0) {
      setMessage(
        `Loaded ${loadedCount} routes. ${failedCount} route requests failed.`
      );
    } else {
      setMessage(
        `Displaying ${loadedCount} routes and ${totalStops} stops.`
      );
    }
  }

  // ==================================================
  // TAB SWITCHING
  // ==================================================

  function switchTab(tab) {
    activeTab = tab;

    $("busesTab").classList.toggle(
      "active",
      tab === "buses"
    );

    $("linesTab").classList.toggle(
      "active",
      tab === "lines"
    );

    renderCurrentTab();

    // Leaflet sometimes needs a size refresh after
    // changing the visible map content.
    setTimeout(() => map.invalidateSize(), 100);
  }

  $("busesTab").addEventListener("click", () => {
    switchTab("buses");
  });

  $("linesTab").addEventListener("click", () => {
    switchTab("lines");
  });

  // ==================================================
  // CURRENT TAB RENDERING
  // ==================================================

  function renderCurrentTab() {
    if (activeTab === "buses") {
      removeBusMarkers();

      renderBuses();

      for (const layer of routeGeometryLayers.values()) {
        if (map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      }

      const selectedCount = latestVehicles.filter(vehicle =>
        isRouteSelected(vehicle.route)
      ).length;

      setMessage(
        `Showing ${selectedCount} buses on selected routes.`
      );
    } else {
      removeBusMarkers();
      updateRouteLayers();
    }
  }

  // ==================================================
  // REFRESH VEHICLE DATA
  // ==================================================

  async function refresh() {
    if (refreshInProgress) return;

    refreshInProgress = true;
    setStatus("Updating vehicle positions...");

    try {
      const payload = await fetchJsonp(
        getVehicleEndpoint(),
        config.extraQuery || {}
      );

      const responseError =
        payload?.["bustime-response"]?.error;

      if (responseError?.length) {
        throw new Error(
          responseError.map(item => item.msg).join("; ")
        );
      }

      latestVehicles = normalizeVehicles(payload)
        .map(normalizeVehicle)
        .filter(vehicle =>
          vehicle.id &&
          Number.isFinite(vehicle.lat) &&
          Number.isFinite(vehicle.lon) &&
          vehicle.lat !== 0 &&
          vehicle.lon !== 0
        );

      $("updated").textContent =
        new Date().toLocaleTimeString();

      if (activeTab === "buses") {
        renderCurrentTab();
      }

      setStatus(
        `Connected · ${latestVehicles.length} vehicles received`
      );

      if (latestVehicles.length === 0) {
        setMessage(
          "The API responded, but no vehicle records were found."
        );
      }

    } catch (error) {
      console.error("AC Transit refresh error:", error);

      setStatus("Connection error", true);
      setMessage(
        error.message +
        " Check config.js and the browser console."
      );
    } finally {
      refreshInProgress = false;
    }
  }

  // ==================================================
  // INITIALIZE
  // ==================================================

  renderRouteOptions();

  // Show Route 6 buses on initial load.
  renderBuses();

  // Start the live vehicle feed.
  refresh();

  refreshTimer = setInterval(
    refresh,
    refreshSeconds * 1000
  );

})();
