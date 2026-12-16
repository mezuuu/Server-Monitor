# DESIGN.md — Server Monitor Design System (Day Sky & Night Mode)

> **Identity:** Sky-and-Horizon Telemetry Console matching the tactile Day/Night Switch motif.
> **Themes:**
> - **Light Mode (Day Sky):** Crisp sunlit cerulean sky bands, warm sun disc, and clean cloud-white cards.
> - **Night Mode (formerly Dark Mode):** Deep twilight indigo sky bands, cratered moon, 4-point stars, evening clouds, and a warm-lit village skyline along the horizon.

---

## 1. Liveliness Dials (`antislop` Part 3)

| Dial | Value | Rationale (R-31) |
|---|---|---|
| **ENERGY** | `2` (Balanced) | Atmospheric sky & townscape scenery brings strong identity while keeping cards crisp and scannable. |
| **RHYTHM** | `2` (Balanced) | Structured 6-card telemetry rows above a balanced `1.45fr : 1fr` operational split. |
| **MOTION** | `1` (Calm) | Smooth switch thumb transition (`0.28s`), smooth speedometer needle sweeps, zero endless background loops. |

---

## 2. Light Mode — Day Sky Palette (Matching Top Switch)

| Token | Hex | Purpose |
|---|---|---|
| `--bg` | `#bde7fb` | Bright cerulean sky backdrop with subtle horizontal sky bands (`#55b4eb` -> `#88d3f6` -> `#d6f1fd`) |
| `--surface` | `#ffffff` | Crisp cloud-white opaque card surface (`>= 12:1` ink contrast) |
| `--surface-alt` | `#edf7fe` | Soft sky-mist surface for inputs and nested panels |
| `--border` | `#9ed3f0` | Clean sky-blue border separating cards from backdrop |
| `--ink` | `#162a42` | Deep navy sky-ink for crisp readability |
| `--ink-muted` | `#436482` | Slate-cerulean secondary labels (`>= 5.8:1` on `#ffffff`) |
| `--accent` | `#1d74b8` | Clear horizon blue for active tabs, focus rings, and primary actions |
| `--live` / `--live-ink` | `#15803d` / `#ffffff` | Crisp daytime emerald for active controls |
| `--sun` | `#f4de4d` | Switch sun disc & sunlit warm highlight (`#eab308` for readable gauges) |

---

## 3. Night Mode — Starry Indigo & Lit Houses (Matching Bottom Switch)

| Token | Hex | Purpose |
|---|---|---|
| `--bg` | `#1b1d52` | Deep twilight indigo sky canvas with layered bands (`#1a1b4b` -> `#2c2e6b` -> `#464887`) |
| `--surface` | `#23255e` | Solid twilight-indigo card surface keeping telemetry ultra-legible over stars & clouds |
| `--surface-alt` | `#2d3072` | Recessed evening-indigo well for inputs, tables, and logs |
| `--border` | `#4a4d96` | Soft moonlight-lavender border |
| `--ink` | `#f4f5fc` | Crisp moonlight white (`>= 11.5:1` on `#23255e`) |
| `--ink-muted` | `#b8bce0` | Soft starlight lavender secondary text (`>= 6.1:1` on `#23255e`, passes WCAG AA) |
| `--accent` | `#f5b82e` | Warm house-window amber glow for active tabs, focus rings, and highlights |
| `--live` / `--live-ink` | `#34d399` / `#082419` | Luminous mint-emerald for online/healthy controls |
| `--moon` | `#f3f4f8` | Switch cratered moon & starlight accents |

---

## 4. Scenery & Switch Rules (R-01, R-07, R-10, R-25)

- **Toggle Switch (`ThemeSwitch`):** Uses the exact pill-shaped layered-sky toggle from the reference image (`Day Mode` <-> `Night Mode`). Accessible `<button role="switch">` with keyboard focus outline and clear label.
- **Atmospheric Backdrop (`SkyBackdrop`):** Fixed `z-index: 0`, `pointer-events: none` behind `.app-shell` (`z-index: 1`). Light Mode renders layered sky arcs, sun, and layered clouds; Night Mode renders layered indigo sky bands, cratered moon, 4-point stars, drifting clouds, and dark house silhouettes with warm amber (`#fbbf24`) lit windows along the bottom edge.
- **No Unreadable Glass Stack:** Cards use solid high-contrast surfaces instead of heavy transparent blur (R-10, R-25), so scenery frames the dashboard cleanly without obscuring numbers or logs.
