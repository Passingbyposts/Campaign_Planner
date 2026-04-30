<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import L from 'leaflet';
  import 'leaflet-draw';

  // ─── leaflet-draw 1.0.4 strict-mode patches ─────────────────────────
  // Two functions in leaflet-draw use undeclared variables (`type` in
  // readableArea, `radius` in L.Edit.Circle.prototype._resize) that throw
  // under ES-module strict mode and break Box drawing + Circle editing.
  // We replace _resize with a working copy. The Box bug is sidestepped
  // separately by passing showArea: false to L.Draw.Rectangle below.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Lx = L as any;
  if (Lx.Edit?.Circle?.prototype?._resize) {
    Lx.Edit.Circle.prototype._resize = function (this: {
      _moveMarker: L.Marker;
      _shape: L.Circle;
      _map: L.Map;
    }, latlng: L.LatLng) {
      const moveLatLng = this._moveMarker.getLatLng();
      let radius: number;
      if (Lx.GeometryUtil?.isVersion07x?.()) {
        radius = moveLatLng.distanceTo(latlng);
      } else {
        radius = this._map.distance(moveLatLng, latlng);
      }
      this._shape.setRadius(radius);
      this._map.fire(Lx.Draw.Event.EDITRESIZE, { layer: this._shape });
    };
  }
  import {
    CRS, WORLD_BOUNDS, WORLD_SIZE, WORLD_UNIT_SYMBOL,
    syncFromActiveMap,
    fromLatLng, toLatLng, fmtCoords
  } from '../lib/world';
  import { getCategories, getTerrainBrushes, getMovementSpeeds, mapConfig, type PinCategory, type TerrainBrush, type MovementSpeed } from '../lib/config';
  import {
    activeMap, refreshMapsList, setActiveMap, getAvailableMaps, saveActiveMap,
    type MapEntity
  } from '../lib/activeMap.svelte';
    import {
    listEntities,
    loadEntity,
    saveEntity,
    deleteEntity,
    loadGeojson,
    saveGeojson,
    makeSlug,
    today,
    displayName,
    type Entity
  } from '../lib/entity';
  import { selectEntity, selected } from '../lib/store.svelte';
  import { toast } from '../lib/toast.svelte';
  import { confirmDialog } from '../lib/confirm.svelte';
  import { templateFor, type EntityType } from '../lib/templates';
  import CategoryPicker from './CategoryPicker.svelte';
  import { invalidateConfigCaches } from '../lib/config';
  import { meanderPolyline } from '../lib/meander';

  let mapEl: HTMLDivElement;
  let coordEl: HTMLDivElement;
  let map: L.Map;
  let imageOverlay: L.ImageOverlay | null = null;
  let pinLayer: L.LayerGroup;
  let terrainLayer: L.GeoJSON;
  let paintLayer: L.GeoJSON;
  // Meandered polylines (rivers) are stored as their spine and rendered as
  // a derived "visual" L.Polyline on top. The source layer (in terrainLayer)
  // is what the user edits — N vertex handles for an N-point spine. We track
  // the source→visual mapping so we can rebuild on edit and remove on delete.
  const visualLayers = new Map<L.Layer, L.Polyline>();
  // Visible / Locked (clicks pass through) / Hidden (removed entirely).
  let terrainState: 'visible' | 'locked' | 'hidden' = $state('visible');
  let paintState: 'visible' | 'locked' | 'hidden' = $state('visible');
  // Paint annotation drawing state.
  let paintMode: 'box' | 'circle' | 'line' | null = $state(null);
  let paintColor = $state('#d4af37');
  let paintWeight = $state(3);
  let paintFill = $state(false);
  let paintDrawHandler: { enable: () => void; disable: () => void } | null = null;
  let editingPaint: L.Layer | null = $state(null);
  let resizeObs: ResizeObserver | null = null;
  let pinMarkers = new Map<string, L.Marker>();
  let categories: PinCategory[] = $state([]);
  let brushes: TerrainBrush[] = $state([]);
  let mapsList: MapEntity[] = $state([]);
  let activeCategory: PinCategory | null = $state(null);
  let activeBrush: TerrainBrush | null = $state(null);
  let mapImage: string | null = $state(null);
  let mapImageDim: { width: number; height: number } | null = $state(null);
  let mapStatus: string = $state('');
  let worldBorder: L.Rectangle | null = null;
  let entitiesByPath: Map<string, Entity> = $state(new Map());
  let sidebarOpen = $state(true);
  let sidebarSearch = $state('');
  let sidebarCategory = $state('');
  let viewLocked = $state(false);
  let hiddenCategories: Set<string> = $state(new Set());
  let editingTerrain: L.Layer | null = $state(null);
  // Pending-pin state: when the user clicks the map with a category active,
  // we capture coords and show a floating naming form near the click instead
  // of using window.prompt().
  let pending: { cat: PinCategory; coords: [number, number]; screenX: number; screenY: number } | null = $state(null);
  let pendingName = $state('');
  let pendingInput: HTMLInputElement | undefined = $state();
  // Ruler state
  let speeds: MovementSpeed[] = $state([]);
  let rulerActive = $state(false);
  let rulerPoints: L.LatLng[] = $state([]);
  let rulerLayer: L.Polyline | null = null;
  let rulerVertexLayer: L.LayerGroup | null = null;

  // --- map setup ---

  onMount(async () => {
    [categories, brushes, speeds] = await Promise.all([
      getCategories(),
      getTerrainBrushes(),
      getMovementSpeeds()
    ]);

    map = L.map(mapEl, {
      crs: CRS,
      minZoom: -10,            // overridden via applyFitMinZoom() once layout settles
      maxZoom: 4,
      maxBounds: WORLD_BOUNDS, // lock panning to world
      maxBoundsViscosity: 1.0, // hard-stop at edges (no rubber-banding)
      zoomSnap: 0.25,          // finer zoom steps so fit is precise
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 80,
      zoomControl: true,
      attributionControl: false
    });

    // Custom panes for explicit z-ordering. Default overlayPane (z=400) holds
    // every path-shaped layer in DOM-insertion order, which is too fragile
    // when we want a strict stack: backdrop → paint annotations → terrain →
    // pins. Each pane carries its own z-index. Pins stay in the default
    // markerPane (z=600) above all of these.
    map.createPane('backdropPane').style.zIndex = '200';
    map.createPane('paintPane').style.zIndex = '380';
    map.createPane('terrainPane').style.zIndex = '410';

    // Visible world border — yellow rectangle on top of the backdrop, non-interactive
    worldBorder = L.rectangle(WORLD_BOUNDS, {
      color: '#d4af37',
      weight: 2,
      fill: false,
      interactive: false,
      dashArray: '4 4',
      pane: 'terrainPane'
    }).addTo(map);

    // Resize observer is the source of truth for fit zoom — it fires once
    // the container has its real size, avoiding pre-layout misreads.
    resizeObs = new ResizeObserver(() => {
      if (!mapEl.clientWidth || !mapEl.clientHeight) return;
      map.invalidateSize();
      applyFitMinZoom();
    });
    resizeObs.observe(mapEl);

    pinLayer = L.layerGroup().addTo(map);
    paintLayer = L.geoJSON(undefined, {
      pane: 'paintPane',
      style: (f) => paintStyleFor(f?.properties as PaintProps | undefined),
      pointToLayer: (f, latlng) => paintPointToLayer(f, latlng),
      onEachFeature: (f, layer) => attachPaintHandlers(f, layer)
    }).addTo(map);
    terrainLayer = L.geoJSON(undefined, {
      pane: 'terrainPane',
      style: (f) => styleFor(f?.properties?.kind),
      onEachFeature: (f, layer) => attachTerrainPopup(f, layer)
    }).addTo(map);

    // Coordinate readout.
    map.on('mousemove', (e) => {
      const c = fromLatLng(e.latlng);
      coordEl.textContent = fmtCoords(c);
    });

    // Background-click handler: ruler-vertex / commit-terrain / pending-pin / new-pin.
    // Clicks on layers (pins, polygons) call stopPropagation so they never reach here.
    map.on('click', async (e) => {
      if (rulerActive) {
        addRulerPoint(e.latlng);
        return;
      }
      if (editingTerrain) {
        exitEditMode(true);
        return;
      }
      if (editingPaint) {
        exitPaintEditMode(true);
        return;
      }
      if (pending) {
        cancelPending();
        return;
      }
      if (!activeCategory) return;
      const coords = fromLatLng(e.latlng);
      if (coords[0] < 0 || coords[0] > WORLD_SIZE || coords[1] < 0 || coords[1] > WORLD_SIZE) return;
      await openPendingPin(activeCategory, coords, e.containerPoint);
    });

    // Right-click on the empty map finishes the ruler (keeps line + readout, but stops adding points).
    map.on('contextmenu', (e) => {
      if (rulerActive) {
        L.DomEvent.preventDefault(e.originalEvent);
        rulerActive = false;
        updateMapCursor();
      }
    });

    // Esc commits an in-progress edit and finishes the ruler.
    map.on('keydown', (ev: L.LeafletKeyboardEvent) => {
      if (ev.originalEvent.key !== 'Escape') return;
      if (editingTerrain) exitEditMode(true);
      if (editingPaint) exitPaintEditMode(true);
      if (paintMode) setPaintMode(null);
      if (rulerActive) {
        rulerActive = false;
        updateMapCursor();
      }
    });

    // Backdrop comes from the active map (data/maps/<id>.md image field).
    // Fall back to config/map.yaml if there's no active map yet.
    await tryLoadMapImage(activeMap.image || mapConfig().filename);

    await Promise.all([refreshMapsList(), loadAllPins(), loadTerrain(), loadPaint()]);
    mapsList = getAvailableMaps();

    // Listen for saves from the side panel to refresh marker tooltips.
    window.addEventListener('entity:saved', refreshMarkerLabel);
    window.addEventListener('entity:deleted', onEntityDeleted as EventListener);
    // Refresh categories/brushes/speeds after Settings saves.
    window.addEventListener('config:changed', onConfigChanged);
    // Full reload after Import (zip / demo) — pins, terrain, backdrop.
    window.addEventListener('map:refresh', onMapRefresh);
    // Active map switched (user picked a different map / drilled into a sub-map).
    window.addEventListener('map:changed', onMapChanged);
  });

  async function onMapRefresh() {
    await refreshMapsList();
    mapsList = getAvailableMaps();
    pinLayer.clearLayers();
    pinMarkers.clear();
    for (const v of visualLayers.values()) map.removeLayer(v);
    visualLayers.clear();
    await Promise.all([
      loadAllPins(),
      loadTerrain(),
      loadPaint(),
      tryLoadMapImage(activeMap.image || mapConfig().filename)
    ]);
  }

  async function onMapChanged() {
    // Force WORLD_BOUNDS / WORLD_SIZE / WORLD_UNIT_SYMBOL to reflect the new
    // active map BEFORE we read them below. world.ts also has its own
    // map:changed listener doing this, but listener registration order can
    // drift under Vite HMR and stale bounds leak through into Leaflet —
    // calling sync here directly removes that dependency.
    syncFromActiveMap();
    // Active map changed — reload everything tied to a specific map.
    // Refresh the maps list too: the user may have just created a new map
    // (which auto-loaded as the active one) and we need its siblings up to
    // date so the breadcrumb can walk parent_map all the way to root.
    await refreshMapsList();
    mapsList = getAvailableMaps();
    pinLayer.clearLayers();
    pinMarkers.clear();
    for (const v of visualLayers.values()) map.removeLayer(v);
    visualLayers.clear();
    // Update Leaflet's pan-lock to the new world. maxBounds is captured at
    // L.map() construction; without setMaxBounds the user is locked to the
    // previous map's bounds even after we update WORLD_BOUNDS.
    map.setMaxBounds(WORLD_BOUNDS);
    // Update the world border since size may have changed.
    if (worldBorder) map.removeLayer(worldBorder);
    worldBorder = L.rectangle(WORLD_BOUNDS, {
      color: '#d4af37',
      weight: 2,
      fill: false,
      interactive: false,
      dashArray: '4 4'
    }).addTo(map);
    fitApplied = false;
    applyFitMinZoom();
    await Promise.all([
      loadAllPins(),
      loadTerrain(),
      loadPaint(),
      tryLoadMapImage(activeMap.image || mapConfig().filename)
    ]);
  }

  async function onConfigChanged() {
    invalidateConfigCaches();
    [categories, brushes, speeds] = await Promise.all([
      getCategories(),
      getTerrainBrushes(),
      getMovementSpeeds()
    ]);
    // Restyle terrain layer so brush colour/width edits apply without reload.
    // For meandered rivers, also rebuild the visual layer so the new colour /
    // width / amplitude takes effect.
    terrainLayer.eachLayer((l) => {
      const layer = l as L.Path & { feature?: GeoJSON.Feature };
      const kind = layer.feature?.properties?.kind as string | undefined;
      try { layer.setStyle(styleFor(kind)); } catch { /* not all layers support setStyle */ }
      if (layer.feature && isMeanderFeature(layer.feature) && editingTerrain !== layer) {
        rebuildVisualFromLayer(layer);
      }
    });
  }

  onDestroy(() => {
    window.removeEventListener('entity:saved', refreshMarkerLabel);
    window.removeEventListener('entity:deleted', onEntityDeleted as EventListener);
    window.removeEventListener('config:changed', onConfigChanged);
    window.removeEventListener('map:refresh', onMapRefresh);
    window.removeEventListener('map:changed', onMapChanged);
    resizeObs?.disconnect();
    map?.remove();
  });

  let fitApplied = false;
  function applyFitMinZoom() {
    // Drop the floor first so getBoundsZoom + fitBounds can settle on whatever
    // zoom the new world actually needs. If we leave the previous map's
    // (higher, when coming back from a small sub-map) minZoom in place,
    // fitBounds clamps to it and the user gets stuck zoomed in too far.
    map.setMinZoom(-10);
    // `inside: false` returns the largest zoom at which the WHOLE world fits.
    const fitZoom = map.getBoundsZoom(WORLD_BOUNDS, false);
    if (!fitApplied) {
      map.fitBounds(WORLD_BOUNDS, { padding: [10, 10], animate: false });
      fitApplied = true;
    } else if (map.getZoom() < fitZoom) {
      map.setZoom(fitZoom);
    }
    // Now lock the floor at fit-to-world so the user can't zoom out past
    // empty space.
    map.setMinZoom(fitZoom);
  }

  // --- image backdrop ---

  async function tryLoadMapImage(name: string) {
    const url = `/assets/maps/${name}`;
    const probe = await fetch(url, { method: 'HEAD' }).catch(() => null);
    if (!probe || !probe.ok) return false;
    mapImage = url;
    if (imageOverlay) map.removeLayer(imageOverlay);
    imageOverlay = L.imageOverlay(url, WORLD_BOUNDS, {
      interactive: false,    // clicks pass through to map (for pin placement)
      className: 'world-backdrop',
      pane: 'backdropPane'
    }).addTo(map);
    imageOverlay.bringToBack();

    // Read natural dimensions for the pixel-scale readout. We probe via a fresh
    // Image() because L.ImageOverlay doesn't expose them after load.
    const img = new Image();
    img.onload = () => { mapImageDim = { width: img.naturalWidth, height: img.naturalHeight }; };
    img.src = url;

    return true;
  }

  async function uploadMap(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    mapStatus = `uploading ${(file.size / 1024).toFixed(0)} KB…`;
    // Replace the active map's backdrop. If the map has no image yet, name
    // it after the map id so the file system stays organised.
    const target = activeMap.image || `${activeMap.id}.png`;
    try {
      const r = await fetch(`/assets/maps/${target}`, {
        method: 'PUT',
        headers: { 'content-type': file.type || 'image/png' },
        body: file
      });
      if (!r.ok) {
        mapStatus = `upload failed (${r.status})`;
        return;
      }
      // If this is a new map's first image, persist it to data/maps/<id>.md.
      if (!activeMap.image) {
        activeMap.image = target;
        await saveActiveMap();
      }
      const ok = await tryLoadMapImage(`${target}?t=` + Date.now());
      mapStatus = ok ? `loaded · ${(file.size / 1024).toFixed(0)} KB` : 'uploaded but probe failed';
    } catch (e) {
      mapStatus = `error: ${(e as Error).message}`;
    } finally {
      input.value = '';
    }
  }

  // --- pins ---

  async function loadAllPins() {
    const files = await listEntities('locations');
    pinLayer.clearLayers();
    pinMarkers.clear();
    const map2 = new Map<string, Entity>();
    for (const rel of files) {
      if (!rel.endsWith('.md')) continue;
      const path = `locations/${rel}`;
      const entity = await loadEntity(path);
      if (!entity) continue;
      // Multi-map: only show pins on the active map. Pins without a `map`
      // field fall back to the active map id (so legacy / hand-edited files
      // appear somewhere rather than vanishing). Skip everything else BEFORE
      // adding to entitiesByPath so the sidebar list matches the markers.
      const pinMap = (entity.frontmatter.map as string | undefined) ?? activeMap.id;
      if (pinMap !== activeMap.id) continue;
      map2.set(path, entity);
      if (entity.frontmatter.coords) addMarker(entity);
    }
    entitiesByPath = map2;
  }

  function categoryFor(type: string | undefined): PinCategory | undefined {
    return categories.find((c) => c.id === type);
  }

  function pinIcon(cat: PinCategory, hasChildMap: boolean): L.DivIcon {
    // Use `||` (not `??`) so an empty-string icon — which happens when a pin
    // type was created via PinTypesEditor and the icon field never filled in —
    // falls through to the label's first char instead of producing a blank
    // marker and crashing on `undefined.toUpperCase()`.
    const ch = (cat.icon?.[0] || cat.label?.[0] || '?').toUpperCase();
    const badge = hasChildMap
      ? `<span class="pin-badge" title="Has sub-map — double-click to enter">▾</span>`
      : '';
    return L.divIcon({
      className: 'aether-pin',
      html: `<div class="pin-dot" style="background:${cat.color}">${ch}${badge}</div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });
  }

  function addMarker(e: Entity) {
    const cat = categoryFor(e.frontmatter.type);
    if (!cat) return;
    const dn = displayName(e.frontmatter);
    const childMap = e.frontmatter.child_map as string | undefined;
    const hasChildMap = !!childMap;
    const m = L.marker(toLatLng(e.frontmatter.coords as [number, number]), {
      icon: pinIcon(cat, hasChildMap),
      title: hasChildMap
        ? `${dn}\nLeft-click: open · Double-click: enter sub-map · Drag: move · Right-click: delete`
        : `${dn}\nLeft-click: open · Drag: move · Right-click: delete`,
      draggable: true,
      autoPan: true
    });
    const tooltipBody = hasChildMap
      ? `<b>${dn}</b><br><span class="cat">${cat.label}</span><br><span class="cat">↳ sub-map</span>`
      : `<b>${dn}</b><br><span class="cat">${cat.label}</span>`;
    m.bindTooltip(tooltipBody, {
      offset: [12, 0],
      direction: 'right'
    });
    m.on('click', async (ev) => {
      L.DomEvent.stopPropagation(ev);
      const fresh = await loadEntity(e.path);
      if (fresh) selectEntity(fresh);
    });
    if (hasChildMap) {
      m.on('dblclick', async (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev as unknown as Event);
        L.DomEvent.preventDefault(ev.originalEvent as unknown as Event);
        const ok = await setActiveMap(childMap!);
        if (!ok) toast.err(`Sub-map '${childMap}' not found`);
      });
    }
    m.on('dragend', async () => {
      const ll = m.getLatLng();
      const newCoords = fromLatLng(ll);
      // Clamp to world
      newCoords[0] = Math.max(0, Math.min(WORLD_SIZE, newCoords[0]));
      newCoords[1] = Math.max(0, Math.min(WORLD_SIZE, newCoords[1]));
      m.setLatLng(toLatLng(newCoords));
      const fresh = await loadEntity(e.path);
      if (!fresh) return;
      fresh.frontmatter.coords = newCoords;
      await saveEntity(fresh);
      // Keep in-memory cache + side panel in sync
      const next = new Map(entitiesByPath);
      next.set(e.path, fresh);
      entitiesByPath = next;
      if (selected.entity?.path === e.path) selectEntity(fresh);
    });
    m.on('contextmenu', async (ev) => {
      L.DomEvent.stopPropagation(ev.originalEvent);
      L.DomEvent.preventDefault(ev.originalEvent);
      const ok = await confirmDialog({
        title: `Delete pin "${displayName(e.frontmatter)}"?`,
        body: `Removes data/${e.path} from disk.`,
        okLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      try {
        await deleteEntity(e.path);
        pinLayer.removeLayer(m);
        pinMarkers.delete(e.path);
        const next = new Map(entitiesByPath);
        next.delete(e.path);
        entitiesByPath = next;
        if (selected.entity?.path === e.path) selectEntity(null);
        toast.ok(`Deleted ${displayName(e.frontmatter)}`);
      } catch (err) {
        toast.err(`Delete failed: ${(err as Error).message}`);
      }
    });
    pinMarkers.set(e.path, m);
    if (!hiddenCategories.has(cat.id)) m.addTo(pinLayer);
  }

  function refreshMarkerLabel(ev: Event) {
    const path = (ev as CustomEvent<string>).detail;
    if (!path.startsWith('locations/')) return;
    const e = selected.entity;
    if (e && e.path === path) {
      const next = new Map(entitiesByPath);
      next.set(path, e);
      entitiesByPath = next;
      const m = pinMarkers.get(path);
      if (m) m.setTooltipContent(`<b>${displayName(e.frontmatter)}</b><br><span class="cat">${e.frontmatter.type}</span>`);
    }
  }

  function onEntityDeleted(ev: Event) {
    const path = (ev as CustomEvent<string>).detail;
    const m = pinMarkers.get(path);
    if (m) {
      pinLayer.removeLayer(m);
      pinMarkers.delete(path);
    }
    if (entitiesByPath.has(path)) {
      const next = new Map(entitiesByPath);
      next.delete(path);
      entitiesByPath = next;
    }
  }

  async function openPendingPin(cat: PinCategory, coords: [number, number], cp: L.Point) {
    pending = {
      cat,
      coords,
      // Position the floating form just to the right and below the click point,
      // clamped so it stays inside the map container.
      screenX: Math.min(cp.x + 12, mapEl.clientWidth - 240),
      screenY: Math.min(cp.y + 12, mapEl.clientHeight - 64)
    };
    pendingName = '';
    await new Promise<void>((r) => setTimeout(r, 0));
    pendingInput?.focus();
  }

  function cancelPending() {
    pending = null;
    pendingName = '';
  }

  async function commitPending() {
    if (!pending) return;
    const name = pendingName.trim();
    if (!name) return;
    const { cat, coords } = pending;
    const slug = makeSlug(name);
    const path = `${cat.dir}/${slug}.md`;

    const existing = await loadEntity(path);
    if (existing) {
      toast.err(`${path} already exists`);
      return;
    }

    const tpl = templateFor(cat.id as EntityType);
    const entity: Entity = {
      path,
      frontmatter: {
        id: slug,
        name,
        type: cat.id,
        status: 'stub',
        created: today(),
        updated: today(),
        coords,
        // Anchor new pins to the currently-active map so they appear there
        // and only there.
        map: activeMap.id,
        tags: [],
        ...(tpl.frontmatter ?? {})
      },
      body: tpl.body(name)
    };
    try {
      await saveEntity(entity);
      addMarker(entity);
      selectEntity(entity);
      const next = new Map(entitiesByPath);
      next.set(path, entity);
      entitiesByPath = next;
      toast.ok(`Created ${path}`);
    } catch (err) {
      toast.err(`Save failed: ${(err as Error).message}`);
      return;
    }
    pending = null;
    pendingName = '';
    activeCategory = null;
    updateMapCursor();
  }

  function onPendingKey(ev: KeyboardEvent) {
    if (ev.key === 'Enter') { ev.preventDefault(); void commitPending(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); cancelPending(); }
  }

  function setCategory(cat: PinCategory | null) {
    if (paintDrawHandler) { paintDrawHandler.disable(); paintDrawHandler = null; }
    paintMode = null;
    restoreTerrainZ();
    if (!cat) { activeCategory = null; updateMapCursor(); return; }
    activeCategory = activeCategory?.id === cat.id ? null : cat;
    if (activeCategory) activeBrush = null;
    updateMapCursor();
  }

  // --- terrain ---

  function styleFor(kind: string | undefined): L.PathOptions {
    const b = brushes.find((x) => x.id === kind);
    if (!b) return { color: '#888', fillOpacity: 0.25 };
    if (b.kind === 'polyline') {
      return {
        color: b.color,
        opacity: b.fillOpacity ?? 0.85,
        weight: pxFromGameUnits(b.width ?? 20),
        fill: false,
        lineCap: 'round',
        lineJoin: 'round'
      };
    }
    return {
      color: b.color,
      fillColor: b.color,
      fillOpacity: b.fillOpacity,
      weight: 1
    };
  }

  // Map a game-unit width to a CSS-pixel line weight. Leaflet polyline weight
  // is fixed in screen pixels (it doesn't scale with zoom), so we compress
  // a wide range of widths into a sensible pixel band — roads stay skinny,
  // rivers stay fat, no line is hairline-invisible.
  function pxFromGameUnits(units: number): number {
    return Math.max(2, Math.min(18, units / 5));
  }

  // --- paint annotations ---
  // Free-form shapes the user draws on top of the backdrop (boxes, circles,
  // lines). Stored separately from terrain in data/paint/<map-id>.geojson so
  // the two layers can be hidden/locked independently and exported as one
  // unit with the rest of the campaign.

  interface PaintProps {
    kind: 'paint';
    shape: 'box' | 'circle' | 'line';
    color: string;
    weight: number;
    fill?: boolean;
    radius?: number;   // circle only — game units
  }

  function paintStyleFor(p: PaintProps | undefined): L.PathOptions {
    if (!p) return { color: '#888', weight: 2 };
    return {
      color: p.color,
      weight: p.weight ?? 3,
      opacity: 0.9,
      fill: p.shape === 'line' ? false : !!p.fill,
      fillColor: p.color,
      fillOpacity: p.fill ? 0.25 : 0
    };
  }

  // GeoJSON has no Circle type; we store circles as Point + properties.radius
  // and reconstruct the L.Circle on load.
  function paintPointToLayer(f: GeoJSON.Feature, latlng: L.LatLng): L.Layer {
    const props = f.properties as PaintProps | undefined;
    const r = props?.radius ?? 100;
    return L.circle(latlng, { radius: r, pane: 'paintPane', ...paintStyleFor(props) });
  }

  async function loadPaint() {
    const fc = await loadGeojson(`paint/${activeMap.id}.geojson`);
    paintLayer.clearLayers();
    if (fc.features.length) paintLayer.addData(fc as GeoJSON.GeoJsonObject);
    // Re-apply lock/hide so freshly-loaded paint respects the current state.
    applyPaintState();
  }

  function persistPaint() {
    const fc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    paintLayer.eachLayer((l) => {
      const layer = l as L.Layer & { toGeoJSON?: () => GeoJSON.Feature; getRadius?: () => number };
      const gj = layer.toGeoJSON?.();
      if (!gj || gj.type !== 'Feature') return;
      // L.Circle.toGeoJSON returns a Point — preserve the radius separately so
      // load can reconstruct the circle.
      if (typeof layer.getRadius === 'function' && gj.geometry.type === 'Point') {
        gj.properties = { ...(gj.properties ?? {}), radius: layer.getRadius() };
      }
      fc.features.push(gj);
    });
    void saveGeojson(fc, `paint/${activeMap.id}.geojson`);
  }

  function attachPaintHandlers(f: GeoJSON.Feature | undefined, layer: L.Layer) {
    if (!f) return;
    layer.bindTooltip('Annotation — click to edit, drag to move, right-click to delete', {
      sticky: true
    });
    layer.on('click', (ev: L.LeafletEvent) => {
      L.DomEvent.stopPropagation(ev as unknown as Event);
      enterPaintEditMode(layer);
    });
    layer.on('contextmenu', async (ev: L.LeafletEvent) => {
      L.DomEvent.stopPropagation(ev as unknown as Event);
      L.DomEvent.preventDefault(ev as unknown as Event);
      const ok = await confirmDialog({
        title: 'Delete this annotation?',
        body: 'The shape will be removed from paint/<map>.geojson.',
        okLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      if (editingPaint === layer) exitPaintEditMode(false);
      paintLayer.removeLayer(layer);
      persistPaint();
      toast.ok('Annotation removed');
    });
    layer.on('edit', () => persistPaint());
  }

  type EditablePath = L.Path & {
    editing?: { enable: () => void; disable: () => void; enabled: () => boolean };
  };

  function enterPaintEditMode(layer: L.Layer) {
    if (editingPaint === layer) return;
    if (editingPaint) exitPaintEditMode(false);
    const e = layer as EditablePath;
    if (!e.editing) return;
    e.editing.enable();
    editingPaint = layer;
  }

  function exitPaintEditMode(persist = true) {
    const e = editingPaint as EditablePath | null;
    if (!e || !e.editing) {
      editingPaint = null;
      return;
    }
    if (e.editing.enabled()) e.editing.disable();
    editingPaint = null;
    if (persist) persistPaint();
  }

  // While the user is dragging out a paint shape we need to:
  //   1. Drop terrainPane below overlayPane (z=400) so the leaflet-draw
  //      rubberband is visible above terrain.
  //   2. Disable pointer events on every terrain + paint layer so mousemove
  //      reaches leaflet-draw's handler instead of being captured by an
  //      individual L.Path. Without this, dragging a Box across any forest
  //      polygon "swallows" the mousemove and the rubberband stops growing
  //      — that's what made boxes look pixel-sized.
  let _terrainZBackup: string | null = null;
  function suppressTerrainZ() {
    const tPane = map.getPane('terrainPane');
    if (tPane) {
      if (_terrainZBackup === null) _terrainZBackup = tPane.style.zIndex || '410';
      tPane.style.zIndex = '300';
      tPane.style.pointerEvents = 'none';
    }
    // Also kill pointer events on each individual path — pane CSS isn't
    // enough because Leaflet sets pointer-events inline on every L.Path.
    terrainLayer.eachLayer((l) => {
      const el = (l as L.Path & { _path?: SVGElement })._path;
      if (el) el.style.pointerEvents = 'none';
    });
    for (const v of visualLayers.values()) {
      const el = (v as L.Path & { _path?: SVGElement })._path;
      if (el) el.style.pointerEvents = 'none';
    }
    paintLayer.eachLayer((l) => {
      const el = (l as L.Path & { _path?: SVGElement })._path;
      if (el) el.style.pointerEvents = 'none';
    });
  }
  function restoreTerrainZ() {
    const tPane = map.getPane('terrainPane');
    if (tPane) {
      tPane.style.zIndex = _terrainZBackup ?? '410';
      _terrainZBackup = null;
    }
    // Re-apply lock state so pointer-events go back to whatever the user
    // chose (visible/locked/hidden), not whatever we forced during drawing.
    applyTerrainState();
    applyPaintState();
  }

  function setPaintMode(mode: 'box' | 'circle' | 'line' | null) {
    // Cancel any other drawing tool first.
    if (drawHandler) { drawHandler.disable(); drawHandler = null; }
    if (paintDrawHandler) { paintDrawHandler.disable(); paintDrawHandler = null; }
    if (editingPaint) exitPaintEditMode(true);
    // Always restore terrain z if we'd previously suppressed it. New mode
    // (or null) re-suppresses below if it's a draw mode.
    restoreTerrainZ();

    if (!mode || paintMode === mode) {
      paintMode = null;
      activeBrush = null;
      activeCategory = null;
      updateMapCursor();
      return;
    }
    paintMode = mode;
    activeBrush = null;
    activeCategory = null;
    updateMapCursor();

    const shapeOptions = {
      color: paintColor,
      weight: paintWeight,
      opacity: 0.9,
      fillColor: paintColor,
      // Ensure the in-progress rubberband always has *some* fill so the user
      // sees the shape forming during drag, even if their final preference
      // is no-fill. The actual no-fill style is applied in paintStyleFor()
      // when the shape is rendered as part of paintLayer.
      fillOpacity: paintFill ? 0.25 : (mode === 'line' ? 0 : 0.1)
    };

    // While the user is drawing, lower terrainPane below the default
    // overlayPane (z=400) so the leaflet-draw rubberband is visible. We
    // restore the original z-index after CREATED. This avoids fighting
    // leaflet-draw over which pane its rubberband lives in.
    suppressTerrainZ();

    // Clear any stale `draw:created` once-listener from a previously
    // cancelled tool (terrain brush switched mid-flight, etc.). Without this
    // the old handler can fire first and consume the event before our paint
    // handler runs.
    map.off(L.Draw.Event.CREATED as unknown as string);

    if (mode === 'box') {
      // showArea: false avoids leaflet-draw 1.0.4's bug at L.GeometryUtil.readableArea
      // (line ~3161 of leaflet.draw-src.js): an undeclared `type` variable
      // throws a ReferenceError under ES-module strict mode, which kills
      // _onMouseMove → _drawShape after the first frame and leaves the
      // rectangle stuck at pixel size. Circle and Line don't call
      // readableArea so they aren't affected.
      // @ts-expect-error - leaflet-draw types are loose
      paintDrawHandler = new L.Draw.Rectangle(map, { shapeOptions, showArea: false });
    } else if (mode === 'circle') {
      // @ts-expect-error - leaflet-draw types are loose
      paintDrawHandler = new L.Draw.Circle(map, { shapeOptions, showRadius: false });
    } else if (mode === 'line') {
      // @ts-expect-error - leaflet-draw types are loose
      paintDrawHandler = new L.Draw.Polyline(map, { shapeOptions, allowIntersection: true, showLength: false });
    }
    paintDrawHandler?.enable();

    map.once(L.Draw.Event.CREATED as unknown as string, (e: L.LeafletEvent) => {
      const layer = (e as unknown as { layer: L.Layer }).layer;
      const props: PaintProps = {
        kind: 'paint',
        shape: mode,
        color: paintColor,
        weight: paintWeight,
        fill: mode !== 'line' ? paintFill : false
      };
      // L.Circle radius is in CRS units for L.CRS.Simple. Capture it now so
      // persistPaint can stash it in properties.radius.
      const lc = layer as L.Layer & { getRadius?: () => number };
      if (typeof lc.getRadius === 'function') props.radius = lc.getRadius();

      const feature: GeoJSON.Feature = {
        type: 'Feature',
        properties: props as unknown as Record<string, unknown>,
        geometry: (layer as L.Layer & { toGeoJSON: () => GeoJSON.Feature }).toGeoJSON().geometry
      };
      const gj = L.geoJSON(feature, {
        pane: 'paintPane',
        style: () => paintStyleFor(props),
        pointToLayer: (f, latlng) => paintPointToLayer(f, latlng),
        onEachFeature: attachPaintHandlers
      });
      gj.eachLayer((l) => paintLayer.addLayer(l));
      persistPaint();
      // Drawing complete — terrain pane goes back above paint where the
      // user wants it (annotations under terrain).
      restoreTerrainZ();
      // Newly-drawn shape inherits current lock/hide state.
      applyPaintState();
      paintMode = null;
      paintDrawHandler = null;
      updateMapCursor();
    });
  }

  // --- terrain visibility cycle ---

  function cycleTerrainState() {
    if (terrainState === 'visible') terrainState = 'locked';
    else if (terrainState === 'locked') terrainState = 'hidden';
    else terrainState = 'visible';
    applyTerrainState();
  }

  function applyTerrainState() {
    if (terrainState === 'hidden') {
      if (map.hasLayer(terrainLayer)) map.removeLayer(terrainLayer);
      // Hide meander visuals too.
      for (const v of visualLayers.values()) if (map.hasLayer(v)) map.removeLayer(v);
      return;
    }
    if (!map.hasLayer(terrainLayer)) terrainLayer.addTo(map);
    for (const v of visualLayers.values()) if (!map.hasLayer(v)) v.addTo(map);
    const pe = terrainState === 'locked' ? 'none' : '';
    // Pane-level pointer-events isn't enough — Leaflet sets per-element
    // pointer-events inline on every L.Path SVG element, which overrides
    // the pane's CSS. So we set it directly on each path's _path node.
    terrainLayer.eachLayer((l) => {
      const el = (l as L.Path & { _path?: SVGElement })._path;
      if (el) el.style.pointerEvents = pe;
    });
    for (const v of visualLayers.values()) {
      const el = (v as L.Path & { _path?: SVGElement })._path;
      if (el) el.style.pointerEvents = pe;
    }
    // Belt-and-braces: also set on the pane for any layers that slip past
    // the iteration (e.g. layers added between cycle clicks).
    const pane = map.getPane('terrainPane');
    if (pane) pane.style.pointerEvents = pe;
  }

  function cyclePaintState() {
    if (paintState === 'visible') paintState = 'locked';
    else if (paintState === 'locked') paintState = 'hidden';
    else paintState = 'visible';
    applyPaintState();
  }

  function applyPaintState() {
    if (paintState === 'hidden') {
      if (map.hasLayer(paintLayer)) map.removeLayer(paintLayer);
      return;
    }
    if (!map.hasLayer(paintLayer)) paintLayer.addTo(map);
    const pe = paintState === 'locked' ? 'none' : '';
    paintLayer.eachLayer((l) => {
      const el = (l as L.Path & { _path?: SVGElement })._path;
      if (el) el.style.pointerEvents = pe;
    });
    const pane = map.getPane('paintPane');
    if (pane) pane.style.pointerEvents = pe;
  }

  // --- meander visual layers (rivers) ---

  function isMeanderFeature(f: GeoJSON.Feature | undefined): boolean {
    if (!f || f.geometry?.type !== 'LineString') return false;
    const kind = f.properties?.kind as string | undefined;
    if (!kind) return false;
    const b = brushes.find((x) => x.id === kind);
    return b?.kind === 'polyline' && !!b.meander;
  }

  // Stable seed per feature so the wobble is deterministic across reloads.
  function meanderSeed(coords: [number, number][]): number {
    let h = 0;
    for (const [x, y] of coords) {
      h = (h * 31 + Math.round(x * 1000)) | 0;
      h = (h * 31 + Math.round(y * 1000)) | 0;
    }
    return Math.abs(h);
  }

  function buildVisual(f: GeoJSON.Feature): L.Polyline | null {
    const kind = f.properties?.kind as string | undefined;
    const b = brushes.find((x) => x.id === kind);
    if (!b || !b.meander || f.geometry?.type !== 'LineString') return null;
    const spine = (f.geometry.coordinates as [number, number][]);
    if (spine.length < 2) return null;
    const wobbled = meanderPolyline(spine, {
      amplitude: b.meander_amplitude ?? 80,
      frequency: b.meander_frequency ?? 0.005,
      seed: meanderSeed(spine)
    });
    const latlngs = wobbled.map(([x, y]) => toLatLng([x, y]));
    return L.polyline(latlngs, {
      color: b.color,
      opacity: b.fillOpacity ?? 0.85,
      weight: pxFromGameUnits(b.width ?? 20),
      fill: false,
      lineCap: 'round',
      lineJoin: 'round',
      // The source spine layer is hidden (opacity 0) so it can't receive
      // clicks. The visual IS what the user sees, so clicks happen here —
      // we delegate them to the source layer's edit/delete handlers.
      interactive: true,
      pane: 'terrainPane'
    });
  }

  // Source layer for a meandered river is normally invisible (user sees the
  // visual). On edit, we restyle it to show the spine + dashed line so the
  // user can see what they're dragging.
  function setSpineHidden(layer: L.Layer, hidden: boolean) {
    const path = layer as L.Path & { feature?: GeoJSON.Feature };
    if (hidden) {
      path.setStyle({ opacity: 0, fillOpacity: 0, weight: 0 });
    } else {
      const kind = path.feature?.properties?.kind as string | undefined;
      const b = brushes.find((x) => x.id === kind);
      path.setStyle({
        color: b?.color ?? '#888',
        opacity: 0.6,
        weight: 2,
        dashArray: '4 4',
        fill: false
      });
    }
  }

  function attachVisualIfMeander(f: GeoJSON.Feature, sourceLayer: L.Layer) {
    if (!isMeanderFeature(f)) return;
    const vis = buildVisual(f);
    if (!vis) return;
    vis.addTo(map);
    visualLayers.set(sourceLayer, vis);
    setSpineHidden(sourceLayer, true);
    // Forward clicks/right-clicks on the visible river to the spine layer's
    // edit/delete logic. Without this, rivers would be uneditable because the
    // spine source is invisible (opacity 0) and never gets the click.
    const kind = (f.properties?.kind as string | undefined) ?? '?';
    vis.bindTooltip(`Terrain: ${kind} — click to edit, right-click to delete`, { sticky: true });
    vis.on('click', (ev: L.LeafletEvent) => {
      L.DomEvent.stopPropagation(ev as unknown as Event);
      enterEditMode(sourceLayer);
    });
    vis.on('contextmenu', async (ev: L.LeafletEvent) => {
      L.DomEvent.stopPropagation(ev as unknown as Event);
      L.DomEvent.preventDefault(ev as unknown as Event);
      const ok = await confirmDialog({
        title: `Delete this ${kind}?`,
        body: 'The painted shape will be removed from terrain.geojson.',
        okLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      if (editingTerrain === sourceLayer) exitEditMode(false);
      removeVisual(sourceLayer);
      terrainLayer.removeLayer(sourceLayer);
      persistTerrain();
      toast.ok(`Removed ${kind}`);
    });
  }

  function removeVisual(sourceLayer: L.Layer) {
    const v = visualLayers.get(sourceLayer);
    if (v) {
      map.removeLayer(v);
      visualLayers.delete(sourceLayer);
    }
  }

  function rebuildVisualFromLayer(sourceLayer: L.Layer) {
    const path = sourceLayer as L.Path & {
      feature?: GeoJSON.Feature;
      toGeoJSON?: () => GeoJSON.Feature;
    };
    if (!path.feature || !path.toGeoJSON) return;
    // toGeoJSON reads current latlngs (post-edit). Update the feature's stored
    // geometry so subsequent persistTerrain() picks up the edited spine.
    const fresh = path.toGeoJSON();
    path.feature.geometry = fresh.geometry;
    removeVisual(sourceLayer);
    attachVisualIfMeander(path.feature, sourceLayer);
  }

  function attachTerrainPopup(f: GeoJSON.Feature | undefined, layer: L.Layer) {
    if (!f) return;
    const kind = f.properties?.kind ?? '?';
    layer.bindTooltip(`Terrain: ${kind} — click to edit, drag to move, right-click to delete`, {
      sticky: true
    });

    // Meandered rivers: the source layer holds the spine and is normally
    // hidden; a separate visual L.Polyline shows the wobbled curve.
    attachVisualIfMeander(f, layer);

    layer.on('click', (ev: L.LeafletEvent) => {
      L.DomEvent.stopPropagation(ev as unknown as Event);
      enterEditMode(layer);
    });

    layer.on('contextmenu', async (ev: L.LeafletEvent) => {
      L.DomEvent.stopPropagation(ev as unknown as Event);
      L.DomEvent.preventDefault(ev as unknown as Event);
      const ok = await confirmDialog({
        title: `Delete this ${kind}?`,
        body: 'The painted shape will be removed from terrain.geojson.',
        okLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      if (editingTerrain === layer) exitEditMode(false);
      removeVisual(layer);
      terrainLayer.removeLayer(layer);
      persistTerrain();
      toast.ok(`Removed ${kind}`);
    });

    enableShapeDrag(layer as L.Polygon);
    // leaflet-draw fires `edit` after each vertex drag completes. For meandered
    // rivers we re-derive the visual layer from the new spine so the wobble
    // updates live; for everything else just persist.
    layer.on('edit', () => {
      if (visualLayers.has(layer)) rebuildVisualFromLayer(layer);
      persistTerrain();
    });
  }

  // --- terrain edit mode ---
  // Click a polygon → vertices appear and become draggable. Click outside (on
  // the map background) → commit and exit. Inside edit mode the shape can also
  // be dragged from any non-vertex point to relocate the whole polygon.

  type EditableLayer = L.Polygon & {
    editing?: { enable: () => void; disable: () => void; enabled: () => boolean };
  };

  function enterEditMode(layer: L.Layer) {
    if (editingTerrain === layer) return;
    if (editingTerrain) exitEditMode(false);
    // For meandered rivers: hide the visual and reveal the spine so the user
    // can drag the (small number of) spine handles instead of every wobble
    // vertex.
    if (visualLayers.has(layer)) {
      const v = visualLayers.get(layer)!;
      map.removeLayer(v);
      visualLayers.delete(layer);
      setSpineHidden(layer, false);
    }
    const e = layer as EditableLayer;
    if (!e.editing) return;
    e.editing.enable();
    editingTerrain = layer;
  }

  function exitEditMode(persist = true) {
    const e = editingTerrain as EditableLayer | null;
    if (!e?.editing) {
      editingTerrain = null;
      return;
    }
    if (e.editing.enabled()) e.editing.disable();
    const wasEditing = editingTerrain;
    editingTerrain = null;
    if (persist) persistTerrain();
    // Re-derive the meander visual from the (possibly edited) spine. Done
    // after persist so the saved geojson and the visual stay consistent.
    if (wasEditing) {
      const path = wasEditing as L.Path & { feature?: GeoJSON.Feature };
      if (path.feature && isMeanderFeature(path.feature)) {
        rebuildVisualFromLayer(wasEditing);
      }
    }
  }

  // --- in-edit polygon drag (move whole shape) ---
  // The trick: leaflet-draw's edit handler captures `poly._latlngs` by
  // reference at construction time. A setLatLngs() that REPLACES the array
  // would orphan the handler — vertex markers stay anchored to the old points.
  // So we mutate each LatLng object in place (the handler's reference stays
  // valid) and reposition each vertex marker by hand in lockstep.
  function enableShapeDrag(layer: L.Polygon) {
    let dragging = false;
    let startLL: L.LatLng | null = null;
    let origPositions: { lat: number; lng: number }[][] = [];

    function getRings(): L.LatLng[][] {
      const raw = layer.getLatLngs();
      return (Array.isArray(raw[0]) ? raw : [raw]) as L.LatLng[][];
    }

    function down(ev: L.LeafletMouseEvent) {
      if (editingTerrain !== layer) return;
      const target = ev.originalEvent.target as HTMLElement | null;
      if (target?.classList?.contains('leaflet-edit-marker')) return;

      L.DomEvent.stopPropagation(ev.originalEvent);
      dragging = true;
      startLL = ev.latlng;
      origPositions = getRings().map((r) => r.map((ll) => ({ lat: ll.lat, lng: ll.lng })));
      map.dragging.disable();
      map.on('mousemove', move);
      map.on('mouseup', up);
    }
    function move(ev: L.LeafletMouseEvent) {
      if (!dragging || !startLL) return;
      const dlat = ev.latlng.lat - startLL.lat;
      const dlng = ev.latlng.lng - startLL.lng;
      const rings = getRings();
      // Mutate in place so leaflet-draw's captured _latlngs reference stays live.
      for (let r = 0; r < rings.length; r++) {
        for (let i = 0; i < rings[r].length; i++) {
          rings[r][i].lat = origPositions[r][i].lat + dlat;
          rings[r][i].lng = origPositions[r][i].lng + dlng;
        }
      }
      layer.redraw();

      // Reposition vertex markers in lockstep — they store their own LatLng
      // copies so visual sync needs explicit setLatLng calls.
      const ed = (layer as EditableLayer).editing as unknown as { _markers?: L.Marker[] };
      const flat = rings[0];
      if (ed?._markers) {
        for (let i = 0; i < ed._markers.length && i < flat.length; i++) {
          ed._markers[i].setLatLng(flat[i]);
        }
      }
    }
    function up() {
      if (!dragging) return;
      dragging = false;
      map.dragging.enable();
      map.off('mousemove', move);
      map.off('mouseup', up);
      persistTerrain();
    }
    layer.on('mousedown', down);
  }

  async function loadTerrain() {
    const fc = await loadGeojson(`terrain/${activeMap.id}.geojson`);
    // One-time migration: features written by older versions stored
    // densified meander coords plus the original spine in properties.spine.
    // Now we keep the spine in geometry.coordinates and re-derive the visual
    // on render. Replace + clean up properties.spine.
    for (const f of fc.features) {
      const props = f.properties as Record<string, unknown> | null;
      if (
        f.geometry?.type === 'LineString' &&
        props && Array.isArray(props.spine)
      ) {
        f.geometry.coordinates = props.spine as [number, number][];
        delete props.spine;
      }
    }
    // Clear visuals + sources before reload.
    for (const v of visualLayers.values()) map.removeLayer(v);
    visualLayers.clear();
    terrainLayer.clearLayers();
    if (fc.features.length) terrainLayer.addData(fc as GeoJSON.GeoJsonObject);
    // Re-apply lock/hide so freshly-loaded terrain respects the current
    // state (e.g. a map switch shouldn't silently re-enable a locked layer).
    applyTerrainState();
  }

  function persistTerrain() {
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: []
    };
    terrainLayer.eachLayer((l) => {
      const layer = l as L.Layer & { toGeoJSON?: () => GeoJSON.Feature };
      const gj = layer.toGeoJSON?.();
      if (gj && gj.type === 'Feature') fc.features.push(gj);
    });
    void saveGeojson(fc, `terrain/${activeMap.id}.geojson`);
  }

  let drawHandler: L.Draw.Polygon | null = null;

  function setBrush(b: TerrainBrush | null) {
    if (drawHandler) {
      drawHandler.disable();
      drawHandler = null;
    }
    if (paintDrawHandler) { paintDrawHandler.disable(); paintDrawHandler = null; }
    paintMode = null;
    restoreTerrainZ();
    if (!b) {
      activeBrush = null;
      updateMapCursor();
      return;
    }
    if (activeBrush?.id === b.id) {
      activeBrush = null;
      updateMapCursor();
      return;
    }
    activeBrush = b;
    activeCategory = null;
    updateMapCursor();
    const isPolyline = b.kind === 'polyline';
    if (isPolyline) {
      // @ts-expect-error - leaflet-draw types are loose
      drawHandler = new L.Draw.Polyline(map, {
        shapeOptions: {
          color: b.color,
          opacity: b.fillOpacity ?? 0.85,
          weight: pxFromGameUnits(b.width ?? 20)
        },
        allowIntersection: true,
        showLength: false
      });
    } else {
      // @ts-expect-error - leaflet-draw types are loose
      drawHandler = new L.Draw.Polygon(map, {
        shapeOptions: {
          color: b.color,
          fillColor: b.color,
          fillOpacity: b.fillOpacity,
          weight: 1
        },
        allowIntersection: false,
        showArea: false
      });
    }
    drawHandler.enable();
    // Clear any stale paint draw listener from a previously cancelled mode.
    map.off(L.Draw.Event.CREATED as unknown as string);

    map.once(L.Draw.Event.CREATED as unknown as string, (e: L.LeafletEvent) => {
      const layer = (e as unknown as { layer: L.Layer }).layer;
      const feature = (layer as L.Layer & { toGeoJSON: () => GeoJSON.Feature }).toGeoJSON();
      // For meandered rivers we now store ONLY the spine. The visual wobble
      // is derived on render via attachVisualIfMeander() inside the
      // onEachFeature handler. This means edit mode shows N spine handles
      // (one per click), not ~16N wobble vertices.
      feature.properties = { ...(feature.properties ?? {}), kind: activeBrush?.id };
      const gj = L.geoJSON(feature, {
        style: () => styleFor(activeBrush?.id),
        onEachFeature: attachTerrainPopup
      });
      gj.eachLayer((l) => terrainLayer.addLayer(l));
      persistTerrain();
      // Re-apply lock state so a newly-painted feature inherits the same
      // pointer-events as its siblings.
      applyTerrainState();
      activeBrush = null;
      drawHandler = null;
      updateMapCursor();
    });
  }

  function updateMapCursor() {
    if (!mapEl) return;
    if (rulerActive) mapEl.style.cursor = 'crosshair';
    else if (activeCategory) mapEl.style.cursor = 'crosshair';
    else if (activeBrush) mapEl.style.cursor = 'cell';
    else if (paintMode) mapEl.style.cursor = 'crosshair';
    else mapEl.style.cursor = '';
  }

  // --- hide-by-category ---

  function toggleCategoryVisibility(catId: string) {
    const next = new Set(hiddenCategories);
    if (next.has(catId)) next.delete(catId);
    else next.add(catId);
    hiddenCategories = next;
    applyCategoryVisibility();
  }

  function applyCategoryVisibility() {
    for (const [path, marker] of pinMarkers) {
      const e = entitiesByPath.get(path);
      const type = e?.frontmatter.type as string | undefined;
      if (!type) continue;
      const hidden = hiddenCategories.has(type);
      const onMap = pinLayer.hasLayer(marker);
      if (hidden && onMap) pinLayer.removeLayer(marker);
      else if (!hidden && !onMap) pinLayer.addLayer(marker);
    }
  }

  // --- ruler ---
  // Ephemeral measurement tool. Click on the map to drop vertices; a polyline
  // connects them and the readout shows running total distance + estimated
  // travel time at each speed in config/movement.yaml. Right-click or Esc
  // finishes (line stays visible but no more points are added). Activate again
  // to extend; click "Clear" to wipe.

  function toggleRuler() {
    rulerActive = !rulerActive;
    if (rulerActive) {
      // Mutually exclusive with pin placement / terrain paint / pending pin.
      activeCategory = null;
      activeBrush = null;
      if (drawHandler) { drawHandler.disable(); drawHandler = null; }
      if (pending) cancelPending();
    }
    updateMapCursor();
  }

  function addRulerPoint(ll: L.LatLng) {
    rulerPoints = [...rulerPoints, ll];
    redrawRuler();
  }

  function clearRuler() {
    rulerPoints = [];
    if (rulerLayer) { map.removeLayer(rulerLayer); rulerLayer = null; }
    if (rulerVertexLayer) { map.removeLayer(rulerVertexLayer); rulerVertexLayer = null; }
  }

  function redrawRuler() {
    if (rulerLayer) map.removeLayer(rulerLayer);
    if (rulerVertexLayer) map.removeLayer(rulerVertexLayer);
    if (rulerPoints.length === 0) return;
    rulerLayer = L.polyline(rulerPoints, {
      color: '#d4af37',
      weight: 3,
      dashArray: '6 4',
      interactive: false
    }).addTo(map);
    rulerVertexLayer = L.layerGroup().addTo(map);
    rulerPoints.forEach((p, i) => {
      L.circleMarker(p, {
        radius: 5,
        color: '#fff',
        fillColor: '#d4af37',
        fillOpacity: 1,
        weight: 2,
        interactive: false
      }).bindTooltip(`vertex ${i + 1}`, { permanent: false }).addTo(rulerVertexLayer!);
    });
  }

  // Total distance in metres.
  // IMPORTANT: latlng.distanceTo() *always* uses the Earth haversine formula
  // regardless of the map's CRS — that would treat our game-unit coords as
  // degrees and inflate distances by ~100x. We use CRS.Simple's flat
  // euclidean distance instead, which returns raw delta-units (== metres at
  // our 1-unit-per-metre scale).
  let rulerDistance = $derived.by(() => {
    let m = 0;
    for (let i = 1; i < rulerPoints.length; i++) {
      m += CRS.distance(rulerPoints[i - 1], rulerPoints[i]);
    }
    return m;
  });

  function fmtDistance(m: number): string {
    if (m < 1000) return `${m.toFixed(0)} m`;
    return `${(m / 1000).toFixed(2)} km`;
  }

  function fmtDuration(seconds: number): string {
    if (!isFinite(seconds) || seconds <= 0) return '—';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}h ${m.toString().padStart(2, '0')}m`;
    if (m > 0) return `${m}m ${s.toString().padStart(2, '0')}s`;
    return `${s}s`;
  }

  // --- view lock ---
  // Locks panning + scroll/box/double-click zoom + keyboard pan.
  // Pin placement (single click), pin clicks, and terrain drawing all still work,
  // and so does the manual zoom-control button so the user can step zoom levels.
  // The persisted layers (pins & terrain) auto-save on every change, so locking
  // doesn't need an explicit "save" step — the state is already on disk.
  function toggleLock() {
    viewLocked = !viewLocked;
    if (!map) return;
    if (viewLocked) {
      map.dragging.disable();
      map.scrollWheelZoom.disable();
      map.boxZoom.disable();
      map.doubleClickZoom.disable();
      map.keyboard.disable();
    } else {
      map.dragging.enable();
      map.scrollWheelZoom.enable();
      map.boxZoom.enable();
      map.doubleClickZoom.enable();
      map.keyboard.enable();
    }
  }

  // --- sidebar helpers ---

  let groupedLocations = $derived.by(() => {
    const q = sidebarSearch.trim().toLowerCase();
    const groups = new Map<string, Entity[]>();
    for (const e of entitiesByPath.values()) {
      const type = (e.frontmatter.type as string) ?? 'other';
      if (sidebarCategory && type !== sidebarCategory) continue;
      if (q) {
        const id = ((e.frontmatter.id as string) ?? '').toLowerCase();
        const name = displayName(e.frontmatter).toLowerCase();
        const tags = ((e.frontmatter.tags as string[]) ?? []).join(' ').toLowerCase();
        const body = e.body.toLowerCase();
        if (!id.includes(q) && !name.includes(q) && !tags.includes(q) && !body.includes(q)) continue;
      }
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type)!.push(e);
    }
    return categories
      .map((c) => ({ cat: c, entities: groups.get(c.id) ?? [] }))
      .filter((g) => g.entities.length > 0);
  });

  let totalShown = $derived(groupedLocations.reduce((n, g) => n + g.entities.length, 0));

  // Breadcrumb trail for the active map. Walks parent_map up to the root,
  // then appends the active map. Computed as $derived so reactivity is
  // explicit — Svelte 5 picks up activeMap.id / parent_map / name + mapsList
  // as deps cleanly (a {@const} IIFE missed updates in some cases).
  const trail = $derived.by<{ id: string; name: string }[]>(() => {
    const out: { id: string; name: string }[] = [];
    if (!activeMap.id) return out;
    let cur: MapEntity | undefined = {
      id: activeMap.id,
      name: activeMap.name,
      image: activeMap.image,
      size: activeMap.size,
      unit: activeMap.unit,
      unit_symbol: activeMap.unit_symbol,
      parent_pin: activeMap.parent_pin,
      parent_map: activeMap.parent_map
    };
    let guard = 0;
    while (cur && cur.parent_map && guard++ < 10) {
      const p = mapsList.find((m) => m.id === cur!.parent_map);
      if (!p) break;
      out.unshift({ id: p.id, name: p.name });
      cur = p;
    }
    out.push({ id: activeMap.id, name: activeMap.name });
    return out;
  });

  async function flyToEntity(e: Entity) {
    const coords = e.frontmatter.coords as [number, number] | undefined;
    if (coords && map) {
      const target = toLatLng(coords);
      const targetZoom = Math.max(map.getZoom(), 0);
      map.flyTo(target, targetZoom, { duration: 0.6 });
      // Pop the marker tooltip briefly so the user sees where it landed.
      const m = pinMarkers.get(e.path);
      if (m) m.openTooltip();
    }
    const fresh = await loadEntity(e.path);
    if (fresh) selectEntity(fresh);
  }
</script>

<div class="wrap">
  {#if mapsList.length > 1 || activeMap.parent_map}
    <div class="map-bar">
      <div class="map-switcher">
        <span class="lab">Map:</span>
        <select
          value={activeMap.id}
          onchange={(e) => setActiveMap((e.currentTarget as HTMLSelectElement).value)}
        >
          {#each mapsList as m (m.id)}
            <option value={m.id}>
              {m.parent_map ? '↳ ' : ''}{m.name}
            </option>
          {/each}
        </select>
      </div>
      {#if activeMap.parent_map}
        <nav class="breadcrumb">
          {#each trail as seg, i (seg.id)}
            {#if i > 0}<span class="sep">›</span>{/if}
            {#if i < trail.length - 1}
              <button class="crumb" onclick={() => setActiveMap(seg.id)}>{seg.name}</button>
            {:else}
              <span class="crumb current">{seg.name}</span>
            {/if}
          {/each}
        </nav>
      {/if}
    </div>
  {/if}

  <div class="toolbar">
    <div class="group">
      <label class="upload">
        Map PNG
        <input type="file" accept="image/*" onchange={uploadMap} />
      </label>
      {#if mapStatus}
        <span class="ok" class:warn={mapStatus.startsWith('error') || mapStatus.includes('failed')}>{mapStatus}</span>
      {:else if mapImage}
        <span class="ok">✓ loaded</span>
        {#if mapImageDim}
          {@const mPerPx = WORLD_SIZE / Math.max(mapImageDim.width, mapImageDim.height)}
          <span class="scale-hint" title="World is {WORLD_SIZE.toLocaleString()} {WORLD_UNIT_SYMBOL} square. With this PNG: 1 px = {mPerPx.toFixed(2)} {WORLD_UNIT_SYMBOL}. Square aspect required.">
            {mapImageDim.width}×{mapImageDim.height} · {mPerPx.toFixed(1)} {WORLD_UNIT_SYMBOL}/px
            {#if mapImageDim.width !== mapImageDim.height}
              <span class="warn"> · NOT SQUARE</span>
            {/if}
          </span>
        {/if}
      {:else}
        <span class="warn">no backdrop</span>
      {/if}
      <button
        class:active={viewLocked}
        onclick={toggleLock}
        title={viewLocked ? 'Unlock — re-enable panning + scroll-wheel zoom' : 'Lock view — disable panning + scroll-zoom (use +/− buttons or pin/terrain tools)'}
      >
        {viewLocked ? '🔒 Locked' : '🔓 Lock view'}
      </button>
    </div>

    <div class="group">
      <span class="label">Pins</span>
      <CategoryPicker
        items={categories}
        selectedId={activeCategory?.id ?? null}
        onselect={(c) => setCategory(c)}
        storageKey="map.pins"
        title="Pick a pin type"
      />
      {#if activeCategory}
        <button class="clear-tool" onclick={() => setCategory(null)} title="Stop placing pins">✕</button>
      {/if}
    </div>

    <div class="group">
      <span class="label">Ruler</span>
      <button
        class:active={rulerActive}
        onclick={toggleRuler}
        title="Click on the map to drop measurement points. Right-click or Esc finishes."
      >
        📏 {rulerActive ? 'Active' : 'Measure'}
      </button>
      {#if rulerPoints.length > 0}
        <button onclick={clearRuler} title="Clear the measurement line">Clear</button>
      {/if}
    </div>

    <div class="group">
      <span class="label">Terrain</span>
      <CategoryPicker
        items={brushes}
        selectedId={activeBrush?.id ?? null}
        onselect={(b) => setBrush(b)}
        storageKey="map.terrain"
        title="Pick a terrain brush"
      />
      {#if activeBrush}
        <button class="clear-tool" onclick={() => setBrush(null)} title="Stop painting terrain">✕</button>
      {/if}
      <button
        onclick={cycleTerrainState}
        title={terrainState === 'visible' ? 'Click to lock (visible but not editable)'
              : terrainState === 'locked'  ? 'Click to hide entirely'
              :                              'Click to show again'}
        class:active={terrainState !== 'visible'}
      >
        {terrainState === 'visible' ? '👁 Visible'
        : terrainState === 'locked'  ? '🔒 Locked'
        :                              '🚫 Hidden'}
      </button>
    </div>

    <div class="group paint-group">
      <span class="label">Paint</span>
      <button
        class:active={paintMode === 'box'}
        onclick={() => setPaintMode('box')}
        title="Draw a rectangle"
      >▭ Box</button>
      <button
        class:active={paintMode === 'circle'}
        onclick={() => setPaintMode('circle')}
        title="Draw a circle"
      >◯ Circle</button>
      <button
        class:active={paintMode === 'line'}
        onclick={() => setPaintMode('line')}
        title="Draw a line"
      >╱ Line</button>
      {#if paintMode}
        <button class="clear-tool" onclick={() => setPaintMode(null)} title="Cancel paint">✕</button>
      {/if}
      <span class="paint-color-row" title="Stroke / fill colour">
        <input type="color" bind:value={paintColor} />
      </span>
      <label class="paint-fill" title="Fill rectangles and circles with the same colour at low opacity">
        <input type="checkbox" bind:checked={paintFill} /> fill
      </label>
      <button
        onclick={cyclePaintState}
        title={paintState === 'visible' ? 'Click to lock annotations (visible but not editable)'
              : paintState === 'locked'  ? 'Click to hide annotations entirely'
              :                            'Click to show annotations again'}
        class:active={paintState !== 'visible'}
      >
        {paintState === 'visible' ? '👁 Visible'
        : paintState === 'locked'  ? '🔒 Locked'
        :                            '🚫 Hidden'}
      </button>
    </div>

    <div class="coord">
      <span class="label">Coord</span>
      <div bind:this={coordEl}>—, —</div>
    </div>
  </div>

  <div class="body" class:closed={!sidebarOpen}>
    <aside class="sidebar">
      <div class="sb-head">
        <input
          class="search"
          type="search"
          bind:value={sidebarSearch}
          placeholder="Search locations…"
        />
        <select bind:value={sidebarCategory}>
          <option value="">All</option>
          {#each categories as c}
            <option value={c.id}>{c.label}</option>
          {/each}
        </select>
      </div>
      <div class="card-list">
        {#each groupedLocations as g (g.cat.id)}
          {@const isHidden = hiddenCategories.has(g.cat.id)}
          <div class="group-head" class:hidden-cat={isHidden}>
            <span class="dot" style:background={g.cat.color}></span>
            <span class="g-label">{g.cat.label}</span>
            <span class="g-count">{g.entities.length}</span>
            <button
              class="eye"
              onclick={() => toggleCategoryVisibility(g.cat.id)}
              title={isHidden ? `Show ${g.cat.label} pins on map` : `Hide ${g.cat.label} pins on map`}
            >
              {isHidden ? '🚫' : '👁'}
            </button>
          </div>
          {#each g.entities as e (e.path)}
            {@const status = (e.frontmatter.status as string) ?? 'stub'}
            <button class="loc" class:hidden-cat={isHidden} onclick={() => flyToEntity(e)} title={e.path}>
              <span class="loc-id">{displayName(e.frontmatter)}</span>
              <span class="loc-status" data-s={status}>{status}</span>
            </button>
          {/each}
        {:else}
          <div class="empty">
            {#if entitiesByPath.size === 0}
              No pins yet. Pick a category and click on the map.
            {:else}
              No matches.
            {/if}
          </div>
        {/each}
      </div>
      <div class="sb-foot">{totalShown} / {entitiesByPath.size} shown</div>
    </aside>

    <button class="toggle" onclick={() => (sidebarOpen = !sidebarOpen)} title="Toggle sidebar">
      {sidebarOpen ? '◀' : '▶'}
    </button>

    <div bind:this={mapEl} class="map">
      {#if rulerPoints.length > 0 || rulerActive}
        {@const walkMps = (speeds.find(s => s.id === 'walk')?.mps) ?? 3.5}
        {@const sideKm = WORLD_SIZE / 1000}
        {@const diagKm = sideKm * Math.SQRT2}
        {@const areaKm2 = sideKm * sideKm}
        {@const diagWalkMin = (diagKm * 1000) / walkMps / 60}
        {@const ref50Diag = Math.sqrt(50) * Math.SQRT2}
        {@const ref50Min = (ref50Diag * 1000) / walkMps / 60}
        {@const ref100Diag = Math.sqrt(100) * Math.SQRT2}
        {@const ref100Min = (ref100Diag * 1000) / walkMps / 60}
        <div class="ruler-readout">
          <div class="rr-head">
            <span>📏 Ruler</span>
            <span class="rr-status">{rulerActive ? 'click to add · right-click to finish' : 'finished'}</span>
          </div>
          <div class="rr-distance">{fmtDistance(rulerDistance)}</div>
          {#if rulerDistance > 0}
            <div class="rr-segments">{rulerPoints.length} pt{rulerPoints.length === 1 ? '' : 's'} · {(rulerPoints.length - 1)} segment{rulerPoints.length === 2 ? '' : 's'}</div>
            <div class="rr-times">
              {#each speeds as sp}
                <div class="rr-time-row">
                  <span class="rr-dot" style:background={sp.color}></span>
                  <span class="rr-label">{sp.label}</span>
                  <span class="rr-mps">({sp.mps} m/s)</span>
                  <span class="rr-time">{fmtDuration(rulerDistance / sp.mps)}</span>
                </div>
              {/each}
            </div>
          {/if}

          <div class="rr-world">
            <div class="rr-world-head">World scale (walk @ {walkMps} m/s)</div>
            <div class="rr-world-row">
              <span class="rr-world-label">Current world</span>
              <span class="rr-world-detail">{sideKm.toFixed(1)}×{sideKm.toFixed(1)} km · {areaKm2.toLocaleString()} km² area</span>
            </div>
            <div class="rr-world-row">
              <span class="rr-world-label">Diagonal walk</span>
              <span class="rr-world-detail">{diagKm.toFixed(1)} km · {fmtDuration(diagWalkMin * 60)}</span>
            </div>
            <div class="rr-world-row dim">
              <span class="rr-world-label">Ref: 50 km² area</span>
              <span class="rr-world-detail">{ref50Diag.toFixed(1)} km diag · {fmtDuration(ref50Min * 60)}</span>
            </div>
            <div class="rr-world-row dim">
              <span class="rr-world-label">Ref: 100 km² area</span>
              <span class="rr-world-detail">{ref100Diag.toFixed(1)} km diag · {fmtDuration(ref100Min * 60)}</span>
            </div>
          </div>
        </div>
      {/if}

      {#if pending}
        <div
          class="pending"
          style:left="{pending.screenX}px"
          style:top="{pending.screenY}px"
          role="dialog"
          onclick={(e) => e.stopPropagation()}
          onmousedown={(e) => e.stopPropagation()}
        >
          <span class="dot" style:background={pending.cat.color}></span>
          <span class="cat-label">{pending.cat.label}</span>
          <input
            bind:this={pendingInput}
            bind:value={pendingName}
            onkeydown={onPendingKey}
            onblur={() => { if (!pendingName.trim()) cancelPending(); }}
            placeholder="name…"
          />
          <button
            class="ok"
            onmousedown={(e) => { e.preventDefault(); e.stopPropagation(); void commitPending(); }}
            title="Create (Enter)"
          >✓</button>
          <button
            onmousedown={(e) => { e.preventDefault(); e.stopPropagation(); cancelPending(); }}
            title="Cancel (Esc)"
          >×</button>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .map-bar {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.35rem 0.75rem;
    background: var(--bg-2);
    border-bottom: 1px solid var(--border);
    font-size: 0.78rem;
  }
  .map-switcher {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .map-switcher .lab {
    color: var(--fg-dim);
  }
  .map-switcher select {
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--fg);
    border-radius: 4px;
    padding: 0.25rem 0.5rem;
    font-size: 0.8rem;
    min-width: 160px;
  }
  .map-switcher select:focus {
    outline: none;
    border-color: var(--accent);
  }
  .breadcrumb {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    color: var(--fg-dim);
  }
  .breadcrumb .crumb {
    background: none;
    border: none;
    color: var(--accent);
    cursor: pointer;
    padding: 0.15rem 0.35rem;
    font-size: 0.78rem;
    border-radius: 3px;
  }
  .breadcrumb .crumb:hover { background: var(--bg); }
  .breadcrumb .crumb.current {
    color: var(--fg);
    cursor: default;
    font-weight: 500;
  }
  .breadcrumb .sep { color: var(--fg-dim); }
  :global(.aether-pin .pin-badge) {
    position: absolute;
    bottom: -4px;
    right: -4px;
    background: rgba(0, 0, 0, 0.7);
    color: #fff;
    font-size: 0.6rem;
    width: 12px;
    height: 12px;
    line-height: 12px;
    text-align: center;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.4);
  }

  .wrap {
    display: grid;
    /* Three rows: optional map-bar, toolbar, body. Both top rows are auto so
       only the body grows to fill — without this the toolbar takes the 1fr
       and balloons to half the viewport. */
    grid-template-rows: auto auto 1fr;
    height: 100%;
  }
  .toolbar {
    display: flex;
    gap: 1rem;
    align-items: center;
    padding: 0.5rem 0.75rem;
    background: var(--bg-2);
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .group {
    display: flex;
    gap: 0.3rem;
    align-items: center;
    padding: 0.2rem 0.4rem;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
  }
  .paint-color-row input[type="color"] {
    width: 28px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--border);
    background: var(--bg);
    border-radius: 3px;
    cursor: pointer;
  }
  .paint-fill {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.72rem;
    color: var(--fg-dim);
  }
  .paint-fill input[type="checkbox"] {
    width: auto;
    height: auto;
  }
  .label {
    font-size: 0.72rem;
    text-transform: uppercase;
    color: var(--fg-dim);
    letter-spacing: 0.06em;
    margin-right: 0.2rem;
  }
  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    margin-right: 0.3rem;
    vertical-align: middle;
  }
  .upload {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    cursor: pointer;
  }
  .upload input { display: none; }
  .upload {
    background: var(--bg-3);
    color: var(--fg);
    padding: 0.4rem 0.7rem;
    border-radius: 4px;
    border: 1px solid var(--border);
    font-size: 0.85rem;
  }
  .ok { color: #5eb86b; font-size: 0.78rem; }
  .warn { color: var(--fg-dim); font-size: 0.78rem; }
  .scale-hint {
    font-family: ui-monospace, monospace;
    font-size: 0.72rem;
    color: var(--fg-dim);
    padding: 0.1rem 0.4rem;
    background: var(--bg);
    border-radius: 3px;
    cursor: help;
  }
  .scale-hint .warn { color: #ff8080; font-weight: 600; }
  .body {
    display: grid;
    grid-template-columns: 260px 24px 1fr;
    height: 100%;
    overflow: hidden;
  }
  .body.closed {
    grid-template-columns: 0 24px 1fr;
  }
  .sidebar {
    background: var(--bg-2);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  /* Pin children to specific columns so display:none on the sidebar doesn't
     trigger CSS Grid auto-flow re-shuffling — without this, the toggle and
     map slide left into the wrong columns and the toggle vanishes (lands
     in the 0px column 1) and the map gets squished to 24px. */
  .sidebar { grid-column: 1; }
  .toggle { grid-column: 2; }
  .map { grid-column: 3; }
  .body.closed .sidebar { display: none; }
  .sb-head {
    display: flex;
    gap: 0.4rem;
    padding: 0.5rem;
    border-bottom: 1px solid var(--border);
  }
  .sb-head .search { flex: 1; min-width: 0; }
  .sb-head select { width: auto; }
  .card-list {
    flex: 1;
    overflow-y: auto;
    padding: 0.4rem;
  }
  .group-head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0.6rem 0.2rem 0.3rem;
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--fg-dim);
  }
  .group-head.hidden-cat .g-label,
  .group-head.hidden-cat .dot {
    opacity: 0.4;
  }
  .eye {
    background: transparent;
    border: 1px solid transparent;
    padding: 0.05rem 0.3rem;
    font-size: 0.85rem;
    cursor: pointer;
    line-height: 1;
  }
  .eye:hover {
    border-color: var(--accent-dim);
    background: var(--bg);
  }
  .loc.hidden-cat {
    opacity: 0.45;
  }
  .group-head:first-child { margin-top: 0.2rem; }
  .dot { width: 8px; height: 8px; border-radius: 50%; }
  .g-label { flex: 1; }
  .g-count {
    background: var(--bg);
    color: var(--fg-dim);
    padding: 0.05rem 0.35rem;
    border-radius: 3px;
    font-size: 0.65rem;
  }
  .loc {
    width: 100%;
    text-align: left;
    background: var(--bg-3);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0.35rem 0.5rem;
    color: var(--fg);
    cursor: pointer;
    margin-bottom: 0.25rem;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
  }
  .loc:hover { background: var(--bg); border-color: var(--accent-dim); }
  .loc-id { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .loc-status {
    font-size: 0.6rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 0.05rem 0.3rem;
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg-dim);
  }
  .loc-status[data-s="locked"] { background: rgba(212,175,55,0.2); color: #d4af37; }
  .loc-status[data-s="drafted"] { background: rgba(58,143,183,0.2); color: #69b8e0; }
  .empty { padding: 1rem; color: var(--fg-dim); font-size: 0.82rem; text-align: center; }
  .sb-foot { padding: 0.4rem 0.6rem; font-size: 0.7rem; color: var(--fg-dim); border-top: 1px solid var(--border); }
  .toggle {
    border-radius: 0;
    border-top: none;
    border-bottom: none;
    border-left: none;
    width: 24px;
    background: var(--bg-2);
    font-size: 0.7rem;
  }
  .map {
    position: relative;
    width: 100%;
    height: 100%;
    background: #0d0d10;
    overflow: hidden;
  }
  .ruler-readout {
    position: absolute;
    top: 12px;
    left: 56px;       /* clear the Leaflet zoom-control stack on the upper-left */
    z-index: 700;
    background: var(--bg-2);
    border: 1px solid var(--accent-dim);
    border-radius: 4px;
    padding: 0.5rem 0.7rem;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
    min-width: 220px;
    font-size: 0.78rem;
  }
  .rr-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.25rem;
    margin-bottom: 0.35rem;
    font-weight: 600;
  }
  .rr-status {
    font-weight: 400;
    font-size: 0.65rem;
    color: var(--fg-dim);
  }
  .rr-distance {
    font-size: 1.4rem;
    font-weight: 600;
    color: var(--accent);
    font-family: ui-monospace, monospace;
    margin-bottom: 0.2rem;
  }
  .rr-segments {
    font-size: 0.68rem;
    color: var(--fg-dim);
    margin-bottom: 0.5rem;
  }
  .rr-times {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .rr-time-row {
    display: grid;
    grid-template-columns: 8px auto auto 1fr;
    align-items: center;
    gap: 0.4rem;
    font-family: ui-monospace, monospace;
  }
  .rr-dot { width: 8px; height: 8px; border-radius: 50%; }
  .rr-label { color: var(--fg); }
  .rr-mps { color: var(--fg-dim); font-size: 0.7rem; }
  .rr-time { text-align: right; color: var(--accent); }

  .rr-world {
    margin-top: 0.5rem;
    padding-top: 0.4rem;
    border-top: 1px dashed var(--border);
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .rr-world-head {
    font-size: 0.65rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--fg-dim);
    margin-bottom: 0.15rem;
  }
  .rr-world-row {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    font-family: ui-monospace, monospace;
    font-size: 0.72rem;
  }
  .rr-world-row.dim { color: var(--fg-dim); }
  .rr-world-label { white-space: nowrap; }
  .rr-world-detail { color: var(--accent); text-align: right; }
  .rr-world-row.dim .rr-world-detail { color: var(--fg-dim); }

  .pending {
    position: absolute;
    z-index: 800;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    background: var(--bg-2);
    border: 1px solid var(--accent);
    border-radius: 4px;
    padding: 0.4rem 0.5rem;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
  }
  .pending .dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
  .pending .cat-label {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--fg-dim);
  }
  .pending input { width: 160px; }
  .pending .ok { background: var(--accent-dim); color: #fff; border-color: var(--accent); }
  .coord {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-family: ui-monospace, monospace;
    font-size: 0.85rem;
    color: var(--fg-dim);
  }
  :global(.aether-pin .pin-dot) {
    position: relative;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 2px solid #fff;
    color: #fff;
    font-weight: 700;
    font-size: 0.7rem;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.6);
  }
  :global(.leaflet-tooltip) {
    background: var(--bg-2);
    color: var(--fg);
    border: 1px solid var(--border);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
  }
  :global(.leaflet-tooltip .cat) {
    color: var(--fg-dim);
    font-size: 0.72rem;
  }
</style>
