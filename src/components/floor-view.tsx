"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { T } from "@/lib/i18n";
import { baht } from "@/lib/money";
import { CANVAS, GRID, SHAPES, clampToCanvas, resizeTo, tableSize, type Shape } from "@/lib/floor-geometry";

type Area = { id: string; name: string; sortOrder: number };
type Table = {
  id: string; label: string; seats: number; shape: Shape; areaId: string | null;
  posX: number; posY: number; rotation: 0 | 90 | 180 | 270;
  width: number | null; height: number | null; // null = standard size for the shape
  status: "free" | "seated" | "billed";
  activeOrder: { id: string; subtotalSatang: number; itemCount: number; openedAt: string } | null;
};
type Floor = { canvas: { width: number; height: number }; areas: Area[]; tables: Table[] };

/** Chairs drawn around a table: evenly round a round table, split along the two long sides otherwise. */
function Chairs({ t, w, h }: { t: Table; w: number; h: number }) {
  const dots: [number, number][] = [];
  const n = Math.min(t.seats, 16);
  if (t.shape === "round") {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      dots.push([w / 2 + 9 + Math.cos(a) * (w / 2 + 3), h / 2 + 9 + Math.sin(a) * (h / 2 + 3)]);
    }
  } else if (w >= h) {
    const top = Math.ceil(n / 2), bottom = n - top;
    for (let i = 0; i < top; i++) dots.push([9 + (w / (top + 1)) * (i + 1), 3]);
    for (let i = 0; i < bottom; i++) dots.push([9 + (w / (bottom + 1)) * (i + 1), h + 15]);
  } else {
    const left = Math.ceil(n / 2), right = n - left;
    for (let i = 0; i < left; i++) dots.push([3, 9 + (h / (left + 1)) * (i + 1)]);
    for (let i = 0; i < right; i++) dots.push([w + 15, 9 + (h / (right + 1)) * (i + 1)]);
  }
  return (
    <svg className="chairs" width={w + 18} height={h + 18} aria-hidden="true">
      {dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={4.5} />)}
    </svg>
  );
}

const minutesSince = (iso: string, now: number) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));

/** Other tablets' orders show up within this time while the floor plan is open (live updates come later). */
const REFRESH_MS = 15_000;

export function FloorView({ t, rid, canManage, onOpenTable }: {
  t: T; rid: string; canManage: boolean;
  onOpenTable: (table: { id: string; label: string; orderId: string | null }) => void;
}) {
  const [floor, setFloor] = useState<Floor | null>(null);
  const [edit, setEdit] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [areaFilter, setAreaFilter] = useState<string | null>(null);
  const [newArea, setNewArea] = useState<string | null>(null); // text of the "new area" field while it's open
  const [status, setStatus] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const moved = useRef(new Set<string>());
  const base = `/restaurants/${rid}/floor`;

  const load = useCallback(async () => {
    const f = await api<Floor>(base);
    setFloor(f);
    return f;
  }, [base]);

  useEffect(() => {
    let live = true;
    api<Floor>(base).then((f) => { if (live) setFloor(f); }).catch(() => { if (live) setStatus(t.offline); });
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => { live = false; window.clearInterval(tick); };
  }, [base, t.offline]);

  // While not editing, refresh table status now and then so orders taken on other tablets appear.
  useEffect(() => {
    if (edit) return;
    let live = true;
    const timer = window.setInterval(() => {
      api<Floor>(base).then((f) => { if (live) { setFloor(f); setNow(Date.now()); } }).catch(() => { /* keep showing the last plan */ });
    }, REFRESH_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [base, edit]);

  const fail = (e: unknown) => setStatus(e instanceof ApiFailure ? e.body.message : t.offline);

  const patchLocal = (id: string, p: Partial<Table>) =>
    setFloor((f) => (f ? { ...f, tables: f.tables.map((x) => (x.id === id ? { ...x, ...p } : x)) } : f));

  async function saveTable(id: string, p: Partial<Pick<Table, "label" | "seats" | "shape" | "areaId" | "rotation" | "width" | "height">>) {
    setStatus(t.saving);
    try {
      const saved = await api<Table>(`${base}/tables/${id}`, { method: "PATCH", body: JSON.stringify(p) });
      patchLocal(id, saved);
      setStatus(t.saved);
    } catch (e) {
      fail(e);
      await load();
    }
  }

  async function finishEditing() {
    if (!floor) return;
    if (moved.current.size) {
      setStatus(t.saving);
      try {
        const tables = floor.tables.filter((x) => moved.current.has(x.id)).map(({ id, posX, posY, rotation, width, height }) => ({ id, posX, posY, rotation, width, height }));
        setFloor(await api<Floor>(`${base}/layout`, { method: "PUT", body: JSON.stringify({ tables }) }));
        moved.current.clear();
        setStatus(t.saved);
      } catch (e) {
        fail(e);
        return;
      }
    }
    setEdit(false); setSel(null); setArmed(false); setNewArea(null);
  }

  async function addTable() {
    if (!floor) return;
    const used = new Set(floor.tables.map((x) => x.label));
    let n = floor.tables.length + 1;
    while (used.has(String(n))) n++;
    try {
      const created = await api<Table>(`${base}/tables`, {
        method: "POST", body: JSON.stringify({ label: String(n), areaId: areaFilter }),
      });
      setFloor({ ...floor, tables: [...floor.tables, created] });
      setSel(created.id); setArmed(false);
    } catch (e) { fail(e); }
  }

  async function removeTable(id: string) {
    if (!armed) { setArmed(true); return; }
    try {
      await api(`${base}/tables/${id}`, { method: "DELETE" });
      moved.current.delete(id);
      setFloor((f) => (f ? { ...f, tables: f.tables.filter((x) => x.id !== id) } : f));
      setSel(null); setArmed(false);
    } catch (e) { fail(e); }
  }

  async function addArea(forTable: string | null) {
    const name = (newArea ?? "").trim();
    if (!name) return;
    try {
      const a = await api<Area>(`${base}/areas`, { method: "POST", body: JSON.stringify({ name }) });
      setFloor((f) => (f ? { ...f, areas: [...f.areas, a] } : f));
      setNewArea(null);
      if (forTable) await saveTable(forTable, { areaId: a.id });
    } catch (e) { fail(e); }
  }

  async function removeArea(a: Area) {
    try {
      await api(`${base}/areas/${a.id}`, { method: "DELETE" });
      if (areaFilter === a.id) setAreaFilter(null);
      await load();
    } catch (e) { fail(e); }
  }

  /** Drag in edit mode: follows the pointer, snaps to the grid, stays on the canvas. Saved together on "Done". */
  function startDrag(e: React.PointerEvent<HTMLDivElement>, tb: Table) {
    if (!edit) return;
    e.preventDefault();
    if (sel !== tb.id) { setSel(tb.id); setArmed(false); setNewArea(null); }
    const pointer = e.pointerId;
    const sx = e.clientX, sy = e.clientY, ox = tb.posX, oy = tb.posY;
    // Listen on the window, not the table: the finger can outrun the table, and this needs no pointer capture.
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const [posX, posY] = clampToCanvas(ox + ev.clientX - sx, oy + ev.clientY - sy, tb);
      if (posX !== ox || posY !== oy) moved.current.add(tb.id);
      patchLocal(tb.id, { posX, posY });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /** Arrow keys move the selected table one grid step; Shift + arrows resize it. Layout editing without a pointer. */
  function nudge(e: React.KeyboardEvent, tb: Table) {
    if (!edit) return;
    const d = ({ ArrowLeft: [-GRID, 0], ArrowRight: [GRID, 0], ArrowUp: [0, -GRID], ArrowDown: [0, GRID] } as Record<string, number[]>)[e.key];
    if (!d) return;
    e.preventDefault();
    moved.current.add(tb.id);
    if (e.shiftKey) {
      const [w, h] = tableSize(tb);
      patchLocal(tb.id, resizeTo(tb.posX, tb.posY, w + d[0], h + d[1], tb.rotation));
    } else {
      const [posX, posY] = clampToCanvas(tb.posX + d[0], tb.posY + d[1], tb);
      patchLocal(tb.id, { posX, posY });
    }
  }

  /** Drag the corner handle: the top-left corner stays put, the size follows the pointer on the grid. Saved on "Done". */
  function startResize(e: React.PointerEvent<HTMLSpanElement>, tb: Table) {
    e.preventDefault();
    e.stopPropagation(); // don't start moving the table too
    const pointer = e.pointerId;
    const sx = e.clientX, sy = e.clientY;
    const [w0, h0] = tableSize(tb);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      moved.current.add(tb.id);
      patchLocal(tb.id, resizeTo(tb.posX, tb.posY, w0 + ev.clientX - sx, h0 + ev.clientY - sy, tb.rotation));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  if (!floor) return <p className="hint">{status}</p>;

  const shown = floor.tables.filter((x) => !areaFilter || x.areaId === areaFilter);
  const busy = floor.tables.filter((x) => x.status !== "free");
  const selected = floor.tables.find((x) => x.id === sel);

  return (
    <div className="stack">
      <div className="head">
        <div>
          <h1>{t.floorTitle}</h1>
          <p>{edit ? t.floorEditHint : t.floorHint}</p>
        </div>
        <div className="row">
          {edit ? (
            <>
              <button className="btn" onClick={addTable}>+ {t.addTable}</button>
              <button className="btn pri" onClick={finishEditing}>{t.doneEdit}</button>
            </>
          ) : (
            <>
              <div className="legend">
                <span><b className="free" />{t.free}</span>
                <span><b className="seated" />{t.seated}</span>
              </div>
              {canManage && <button className="btn" onClick={() => { setEdit(true); setStatus(""); }}>{t.editLayout}</button>}
            </>
          )}
        </div>
      </div>

      {!edit && (
        <div className="tiles">
          <div className="tile"><div className="k">{t.seated}</div><div className="v num">{busy.length}<span className="s"> / {floor.tables.length}</span></div></div>
          <div className="tile"><div className="k">{t.free}</div><div className="v num">{floor.tables.length - busy.length}</div></div>
          <div className="tile"><div className="k">{t.seatsL}</div><div className="v num">{floor.tables.reduce((a, x) => a + x.seats, 0)}</div></div>
        </div>
      )}

      {(floor.areas.length > 0 || edit) && (
        <div className="row">
          {floor.areas.length > 0 && (
            <div className="cats" role="group" aria-label={t.areasL}>
              <button className={`chip ${areaFilter === null ? "on" : ""}`} onClick={() => setAreaFilter(null)}>{t.allAreas}</button>
              {floor.areas.map((a) => (
                <span key={a.id} className="chip-wrap">
                  <button className={`chip ${areaFilter === a.id ? "on" : ""}`} onClick={() => setAreaFilter(a.id)}>{a.name}</button>
                  {edit && <button className="chip-x" aria-label={t.removeArea(a.name)} onClick={() => removeArea(a)}>×</button>}
                </span>
              ))}
            </div>
          )}
          {edit && !selected && (newArea === null
            ? <button className="btn ghost" onClick={() => setNewArea("")}>+ {t.newArea.replace("…", "")}</button>
            : <form className="row" onSubmit={(e) => { e.preventDefault(); void addArea(null); }}>
                <input className="input" style={{ width: 180 }} autoFocus value={newArea} placeholder={t.areaPh} onChange={(e) => setNewArea(e.target.value)} />
                <button className="btn" type="submit">{t.add}</button>
              </form>)}
        </div>
      )}

      <div className="floor-wrap">
        <div className={`floor ${edit ? "edit" : ""}`} style={{ width: CANVAS.width, height: CANVAS.height }}
          onPointerDown={(e) => { if (edit && e.target === e.currentTarget) { setSel(null); setArmed(false); } }}>
          {shown.map((tb) => {
            const [w, h] = tableSize(tb);
            const o = tb.activeOrder;
            return (
              <div
                key={tb.id}
                className={`tbl ${tb.shape} ${tb.status !== "free" ? "occ" : ""} ${edit && sel === tb.id ? "sel" : ""}`}
                style={{ left: tb.posX, top: tb.posY, width: w, height: h }}
                tabIndex={0}
                role="button"
                aria-label={t.table(tb.label)}
                aria-pressed={edit ? sel === tb.id : undefined}
                onPointerDown={(e) => startDrag(e, tb)}
                onClick={() => { if (!edit) onOpenTable({ id: tb.id, label: tb.label, orderId: tb.activeOrder?.id ?? null }); }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") { nudge(e, tb); return; }
                  e.preventDefault();
                  if (edit) { setSel(tb.id); setArmed(false); }
                  else onOpenTable({ id: tb.id, label: tb.label, orderId: tb.activeOrder?.id ?? null });
                }}
              >
                <Chairs t={tb} w={w} h={h} />
                {edit && sel === tb.id && (
                  <span className="resize" role="presentation" title={t.resizeL} onPointerDown={(e) => startResize(e, tb)} />
                )}
                <span className="t-l">{tb.label}</span>
                {o ? (
                  <>
                    <span className="t-a num">{baht(o.subtotalSatang)}</span>
                    <span className="t-s">{tb.status === "billed" ? t.billed : t.mins(minutesSince(o.openedAt, now))}</span>
                  </>
                ) : <span className="t-s">{t.seats(tb.seats)}</span>}
              </div>
            );
          })}
        </div>
      </div>

      {edit && selected && (
        <div className="edit-panel" key={selected.id}>
          <label className="field"><span>{t.tableName}</span>
            <input className="input" defaultValue={selected.label} maxLength={12}
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== selected.label) void saveTable(selected.id, { label: v }); else e.target.value = selected.label; }} />
          </label>
          <label className="field"><span>{t.seatsL}</span>
            <input className="input num" type="number" min={1} max={50} defaultValue={selected.seats}
              onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 1 && v <= 50 && v !== selected.seats) void saveTable(selected.id, { seats: v }); else e.target.value = String(selected.seats); }} />
          </label>
          <label className="field"><span>{t.shape}</span>
            <select className="input" value={selected.shape} onChange={(e) => void saveTable(selected.id, { shape: e.target.value as Shape })}>
              {SHAPES.map((s) => <option key={s} value={s}>{t[s]}</option>)}
            </select>
          </label>
          <label className="field"><span>{t.area}</span>
            <select className="input" value={newArea !== null ? "__new" : selected.areaId ?? ""}
              onChange={(e) => {
                if (e.target.value === "__new") { setNewArea(""); return; }
                setNewArea(null);
                void saveTable(selected.id, { areaId: e.target.value || null });
              }}>
              <option value="">{t.noArea}</option>
              {floor.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              <option value="__new">{t.newArea}</option>
            </select>
          </label>
          {newArea !== null && (
            <form className="field" onSubmit={(e) => { e.preventDefault(); void addArea(selected.id); }}>
              <span>{t.newArea.replace("…", "")}</span>
              <div className="row" style={{ flexWrap: "nowrap" }}>
                <input className="input" autoFocus value={newArea} placeholder={t.areaPh} onChange={(e) => setNewArea(e.target.value)} />
                <button className="btn" type="submit">{t.add}</button>
              </div>
            </form>
          )}
          {(() => {
            const [w, h] = tableSize(selected);
            return (
              <div className="field"><span>{t.sizeL}</span>
                <div className="row" style={{ flexWrap: "nowrap" }}>
                  <span className="num size-read">{w} × {h}</span>
                  {w !== h && (
                    <button className="btn" onClick={() => {
                      const rotation = ((selected.rotation + 90) % 360) as Table["rotation"];
                      const [posX, posY] = clampToCanvas(selected.posX, selected.posY, { ...selected, rotation });
                      moved.current.add(selected.id);
                      patchLocal(selected.id, { rotation, posX, posY });
                    }}>{t.rotate}</button>
                  )}
                  {(selected.width !== null || selected.height !== null) && (
                    <button className="btn ghost" onClick={() => {
                      const [posX, posY] = clampToCanvas(selected.posX, selected.posY, { ...selected, width: null, height: null });
                      moved.current.add(selected.id);
                      patchLocal(selected.id, { width: null, height: null, posX, posY });
                    }}>{t.resetSize}</button>
                  )}
                </div>
              </div>
            );
          })()}
          {selected.status !== "free"
            ? <p className="hint">{t.openNoRemove}</p>
            : <button className="btn danger" onClick={() => removeTable(selected.id)}>{armed ? t.confirmRemove : t.removeTable}</button>}
        </div>
      )}
      {edit && !selected && <p className="hint">{t.gridTip}</p>}
      <p className="hint" role="status" aria-live="polite">{status}</p>
    </div>
  );
}
