"use client";
import { useEffect, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { Lang, T } from "@/lib/i18n";
import { toSatang } from "@/lib/money";

type Item = { id: string; name: string; nameTh: string | null; priceSatang: number; categoryId: string | null; isAvailable: boolean; sortOrder: number };
type Category = { id: string; name: string; nameTh: string | null; sortOrder: number; items: Item[] };
type Menu = { categories: Category[]; uncategorized: Item[] };

const NEW = "__new";
/** 8500 → "85", 7050 → "70.50": what the owner would type. */
const priceText = (satang: number) => (satang % 100 ? (satang / 100).toFixed(2) : String(satang / 100));

export function MenuView({ t, lang, rid, canManage }: { t: T; lang: Lang; rid: string; canManage: boolean }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [status, setStatus] = useState("");
  const [armed, setArmed] = useState<string | null>(null); // id of the dish or category waiting for a second tap
  const base = `/restaurants/${rid}/menu`;

  const load = async () => setMenu(await api<Menu>(base));
  useEffect(() => {
    let live = true;
    api<Menu>(base).then((m) => { if (live) setMenu(m); }).catch(() => { if (live) setStatus(t.offline); });
    return () => { live = false; };
  }, [base, t.offline]);

  const fail = (e: unknown) => setStatus(e instanceof ApiFailure ? e.body.message : t.offline);
  const catLabel = (c: Category) => (lang === "th" && c.nameTh) || c.name;

  async function createCategory(name: string): Promise<Category> {
    return api<Category>(`${base}/categories`, { method: "POST", body: JSON.stringify({ name }) });
  }

  /** Saves one field. On failure the caller's input is put back to the saved value, so the screen never shows unsaved text. */
  async function patchItem(item: Item, p: Partial<Item>, input?: HTMLInputElement, saved?: string) {
    setStatus(t.saving);
    try {
      await api<Item>(`${base}/items/${item.id}`, { method: "PATCH", body: JSON.stringify(p) });
      await load();
      setStatus(t.saved);
    } catch (e) {
      fail(e);
      if (input && saved !== undefined) input.value = saved;
      await load();
    }
  }

  async function removeItem(item: Item) {
    if (armed !== item.id) { setArmed(item.id); return; }
    try { await api(`${base}/items/${item.id}`, { method: "DELETE" }); setArmed(null); await load(); } catch (e) { fail(e); }
  }

  async function renameCategory(c: Category, name: string) {
    try { await api(`${base}/categories/${c.id}`, { method: "PATCH", body: JSON.stringify({ name }) }); await load(); setStatus(t.saved); }
    catch (e) { fail(e); await load(); }
  }

  async function removeCategory(c: Category) {
    if (armed !== c.id) { setArmed(c.id); return; }
    try { await api(`${base}/categories/${c.id}`, { method: "DELETE" }); setArmed(null); await load(); } catch (e) { fail(e); }
  }

  if (!menu) return <p className="hint">{status}</p>;

  const count = menu.categories.reduce((a, c) => a + c.items.length, 0) + menu.uncategorized.length;
  const groups: { cat: Category | null; items: Item[] }[] = [
    ...menu.categories.map((c) => ({ cat: c, items: c.items })),
    ...(menu.uncategorized.length ? [{ cat: null, items: menu.uncategorized }] : []),
  ];

  return (
    <div className="stack">
      <div className="head">
        <div>
          <h1>{t.menuTitle}</h1>
          <p>{canManage ? t.menuHint(count) : t.readOnly}</p>
        </div>
      </div>

      {canManage && <AddDish t={t} categories={menu.categories} catLabel={catLabel} createCategory={createCategory}
        onAdd={async (body) => {
          try {
            await api(`${base}/items`, { method: "POST", body: JSON.stringify(body) });
            await load();
            setStatus(t.saved);
            return true;
          } catch (e) { fail(e); await load(); return false; }
        }} />}

      {count === 0 && menu.categories.length === 0 ? (
        <div className="empty"><h3>{t.noDishesH}</h3>{t.noDishes}</div>
      ) : (
        <div className="panel scroll-x" style={{ padding: "6px 8px" }}>
          <table className="mtable">
            <thead>
              <tr>
                <th>{t.name}</th><th>{t.thaiName}</th><th style={{ width: 110 }}>{t.price}</th>
                <th style={{ width: 170 }}>{t.category}</th><th style={{ width: 110 }}>{t.available}</th><th />
              </tr>
            </thead>
            {groups.map(({ cat, items }) => (
              <tbody key={cat?.id ?? "none"}>
                <tr className="catrow">
                  <td colSpan={6}>
                    <div className="catrow-in">
                      {cat && canManage
                        ? <input className="cat-in" defaultValue={cat.name} aria-label={t.category} maxLength={80}
                            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== cat.name) void renameCategory(cat, v); else e.target.value = cat.name; }} />
                        : <span className="cat-name">{cat ? catLabel(cat) : t.uncategorized}</span>}
                      <span className="hint num">{items.length}</span>
                      {cat && canManage && (
                        <button className="btn ghost danger-text" style={{ marginLeft: "auto" }} title={t.deleteCatHint} onClick={() => removeCategory(cat)}>
                          {armed === cat.id ? t.confirm : t.deleteCat}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {items.map((it) => (
                  <tr key={it.id} className={it.isAvailable ? "" : "off"}>
                    <td>
                      <input className="input" defaultValue={it.name} disabled={!canManage} maxLength={80} aria-label={t.name}
                        onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== it.name) void patchItem(it, { name: v }, e.target, it.name); else e.target.value = it.name; }} />
                    </td>
                    <td>
                      <input className="input" defaultValue={it.nameTh ?? ""} disabled={!canManage} maxLength={80} aria-label={t.nameThL} lang="th"
                        onBlur={(e) => { const v = e.target.value.trim(); if (v !== (it.nameTh ?? "")) void patchItem(it, { nameTh: v || null }, e.target, it.nameTh ?? ""); }} />
                    </td>
                    <td>
                      <input className="input num" inputMode="decimal" defaultValue={priceText(it.priceSatang)} disabled={!canManage} aria-label={t.price}
                        onBlur={(e) => {
                          const s = toSatang(e.target.value);
                          if (s !== null && s !== it.priceSatang) { e.target.value = priceText(s); void patchItem(it, { priceSatang: s }, e.target, priceText(it.priceSatang)); }
                          else e.target.value = priceText(it.priceSatang);
                        }} />
                    </td>
                    <td>
                      <select className="input" value={it.categoryId ?? ""} disabled={!canManage} aria-label={t.category}
                        onChange={(e) => void patchItem(it, { categoryId: e.target.value || null })}>
                        <option value="">{t.noCategory}</option>
                        {menu.categories.map((c) => <option key={c.id} value={c.id}>{catLabel(c)}</option>)}
                      </select>
                    </td>
                    <td>
                      <button className={`toggle ${it.isAvailable ? "on" : ""}`} role="switch" aria-checked={it.isAvailable} disabled={!canManage}
                        onClick={() => void patchItem(it, { isAvailable: !it.isAvailable })}>
                        <i aria-hidden="true" />{it.isAvailable ? t.available : t.soldOut}
                      </button>
                    </td>
                    <td className="c">
                      {canManage && <button className="btn ghost danger-text" onClick={() => removeItem(it)}>{armed === it.id ? t.confirm : t.del}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <p className="hint" role="status" aria-live="polite">{status}</p>
    </div>
  );
}

function AddDish({ t, categories, catLabel, createCategory, onAdd }: {
  t: T; categories: Category[]; catLabel: (c: Category) => string;
  createCategory: (name: string) => Promise<Category>;
  onAdd: (body: { name: string; nameTh: string | null; priceSatang: number; categoryId: string | null }) => Promise<boolean>;
}) {
  const [cat, setCat] = useState(categories[0]?.id ?? "");
  const [newCat, setNewCat] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <form className="panel addform" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const f = new FormData(form);
      const name = String(f.get("name") ?? "").trim();
      const price = toSatang(String(f.get("price") ?? ""));
      if (!name) { setError(t.needName); return; }
      if (price === null) { setError(t.needPrice); return; }
      setBusy(true); setError("");
      try {
        let categoryId: string | null = cat || null;
        if (cat === NEW) {
          if (!newCat.trim()) { setError(t.needCat); return; }
          const existing = categories.find((c) => c.name.toLowerCase() === newCat.trim().toLowerCase());
          categoryId = existing ? existing.id : (await createCategory(newCat.trim())).id;
          setCat(categoryId); setNewCat("");
        }
        const ok = await onAdd({ name, nameTh: String(f.get("nameTh") ?? "").trim() || null, priceSatang: price, categoryId });
        if (ok) {
          (form.elements.namedItem("name") as HTMLInputElement).value = "";
          (form.elements.namedItem("nameTh") as HTMLInputElement).value = "";
          (form.elements.namedItem("price") as HTMLInputElement).value = "";
          (form.elements.namedItem("name") as HTMLInputElement).focus();
        }
      } catch (err) {
        setError(err instanceof ApiFailure ? err.body.message : t.offline);
      } finally {
        setBusy(false);
      }
    }}>
      <label className="field"><span>{t.dishName}</span><input className="input" name="name" maxLength={80} placeholder={t.dishPh} required /></label>
      <label className="field"><span>{t.nameThL}</span><input className="input" name="nameTh" maxLength={80} placeholder={t.nameThPh} lang="th" /></label>
      <label className="field"><span>{t.price}</span><input className="input num" name="price" inputMode="decimal" placeholder="65" required /></label>
      <label className="field"><span>{t.category}</span>
        <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">{t.noCategory}</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{catLabel(c)}</option>)}
          <option value={NEW}>{t.newCategory}</option>
        </select>
      </label>
      {cat === NEW && (
        <label className="field"><span>{t.newCategory.replace("…", "")}</span>
          <input className="input" value={newCat} maxLength={80} placeholder={t.catPh} autoFocus onChange={(e) => setNewCat(e.target.value)} />
        </label>
      )}
      <button className="btn pri" type="submit" disabled={busy}>+ {t.addDish}</button>
      {error && <p className="err" role="alert" style={{ gridColumn: "1 / -1" }}>{error}</p>}
    </form>
  );
}

