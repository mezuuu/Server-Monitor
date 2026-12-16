# DESIGN.md — Server Monitor Design System

> **Identity:** Precision Telemetry Instrument & Archival Drafting Console.
> **Core Principle:** Both themes share one physical metaphor — a tactile engineering instrument. Light Mode is *Aged Paper (Kertas Usang)*; Dark Mode is *Nocturnal Drafting Desk* (warm smoked slate with oxidized brass & verdigris inks, replacing generic cold blue-purple AI dark mode).

---

## 1. Liveliness Dials (`antislop` Part 3)

| Dial | Value | Rationale (R-31) |
|---|---|---|
| **ENERGY** | `2` (Balanced) | Operational telemetry dashboard needs clear hierarchy and crisp status contrast without marketing theatrics. |
| **RHYTHM** | `2` (Balanced) | Top telemetry strip uses structured 6-card instrument rows, followed by an asymmetric 1.45fr : 1fr split for Projects vs Tunnels. |
| **MOTION** | `1` (Calm) | Smooth `requestAnimationFrame` needle/arc interpolation on data updates and subtle hover states; zero endless decorative pulses or bouncing. |

---

## 2. Typography & Shape Tokens

- **UI Sans:** `"IBM Plex Sans", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif` — engineered, legible at 11–15px telemetry density without generic SaaS softness (R-06).
- **Telemetry Mono:** `"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace` — used strictly for tabular numbers, ports, URLs, logs, and timestamps, never as oversized decorative headings (R-06).
- **Radius Scale (R-11):** `--radius-sm: 6px` (buttons, inputs, badges), `--radius-md: 10px` (cards). Pill radius (`999px`) is reserved strictly for status dots and the compact battery indicator.

---

## 3. Light Mode — Aged Paper ("Kertas Usang", Preserved)

Retains the existing warm archival parchment palette and vintage drafting-ink accents:

| Token | Hex / Value | Purpose |
|---|---|---|
| `--bg` | `#eae0cc` | Warm aged-paper canvas with subtle fractal fiber grain |
| `--surface` | `#f6efe2` | Elevated parchment card surface |
| `--surface-alt` | `#e6dac4` | Recessed table headers, inputs, and secondary wells |
| `--border` | `#cbb99b` | Crisp warm-sepia hairline border |
| `--ink` | `#2b2318` | Deep espresso ink (WCAG AAA contrast on `#f6efe2`) |
| `--ink-muted` | `#5b4d3b` | Secondary sepia ink (>= 5.4:1 contrast) |
| `--accent` | `#2a527a` | Prussian drafting blue for focus rings and primary actions |
| `--live` / `--live-ink` | `#2c5e3b` / `#faf6ee` | Forest archival green for active/healthy actions |
| `--gauge-cpu` / `--gauge-in` | `#2a527a` | Prussian drafting blue |
| `--gauge-ram` / `--bar-3` | `#a66d14` | Ochre amber ink |
| `--gauge-disk` / `--bar-2` | `#2e6b6b` | Oxidized verdigris teal |
| `--gauge-swap` / `--gauge-out` | `#9e3b2b` / `#b45309` | Iron-oxide crimson & burnt sienna |

---

## 4. Dark Mode — Nocturnal Drafting Desk (Anti-Slop Replacement)

Replaces the generic `#0b0e13` + neon `#3b82f6` / `#a855f7` / `#c8d61c` scheme with a grounded **warm-charcoal & oxidized-brass** palette that feels like the true nocturnal counterpart of Aged Paper.

### Core Surfaces & Typography (Neutral Warm Slate)
| Token | Hex | Purpose & Contrast |
|---|---|---|
| `--bg` | `#141210` | Warm smoked-obsidian canvas (no cold blue cast, no background grid) |
| `--surface` | `#1c1916` | Matte dark-walnut slate card surface |
| `--surface-alt` | `#25211c` | Recessed inputs, code blocks, and well containers |
| `--border` | `#363028` | Warm umber-slate border separating layers without glow |
| `--ink` | `#ede6d8` | Warm archival ivory text (`~13.8:1` contrast on `#1c1916`) |
| `--ink-muted` | `#a89d8c` | Warm stone-grey secondary text (`~6.2:1` contrast on `#1c1916`, passes WCAG AA) |
| `--track` | `#2b2620` | Subtle recessed gauge track |
| `--needle` | `#ede6d8` | Crisp ivory gauge needle with `#8c6d3f` brass hub |

### Core Palette & Accents (R-29: 2 Core + 1 Accent)
| Token | Hex | Role |
|---|---|---|
| `--accent` | `#d99b38` | **Primary Accent (Warm Brass):** focus rings, active tabs, and primary actions |
| `--live` / `--live-ink` | `#3f8f5c` / `#0c1a11` | **Healthy / Live State:** muted sage-emerald (replaces harsh neon green) |
| `--gauge-cpu` / `--bar-1` | `#d99b38` | Warm Brass (CPU Load & primary bar) |
| `--gauge-ram` / `--bar-3` | `#c9b458` | Muted Parchment Gold (RAM usage, replaces harsh `#c8d61c` lime) |
| `--gauge-disk` / `--gauge-in` / `--bar-2` | `#4ea898` | Oxidized Verdigris Teal (Disk & Inbound) |
| `--gauge-swap` / `--gauge-out` / `--bar-4` | `#d46a4c` | Burnished Terracotta Copper (Swap & Outbound, replaces neon `#f43f5e` & `#a855f7` purple) |

### Semantic Status Tokens (Dark)
| State | Background | Ink |
|---|---|---|
| **OK / Ready** | `#14291c` | `#74d493` |
| **Warning** | `#302310` | `#ebb454` |
| **Error / Critical** | `#331715` | `#f08a7e` |

---

## 5. Written Design Decisions (R-31)

- **Why warm smoked slate (`#141210`) instead of `#0b0e13`?** Eliminates the generic AI dark-mode cold blue-black look and creates a cohesive day/night pair with Aged Paper (`#eae0cc`).
- **Why Warm Brass (`#d99b38`) + Verdigris Teal (`#4ea898`) instead of `#3b82f6` + `#a855f7`?** Removes the training-data AI blue/purple/neon-lime cliché while preserving >= 4.5:1 contrast and instant visual separation between CPU, RAM, Disk, and Network.
- **Why drop purple (`#a855f7`) and neon pink (`#f43f5e`)?** Keeps the palette within R-29's disciplined 2-3 core + 1 accent system.
- **Why keep `card-shadow` flat and matte?** Dark surfaces rely on crisp `1px solid #363028` borders and surface-step luminance rather than heavy floating shadows or outer glows (R-12, R-13).
