# Solaris Noir — Design System

Open-PMI 3.0 is re-identified as **Solaris Noir**: dark minimalism built on
obsidian surfaces with warm golden accents. This document describes the system
and the rules that keep it coherent.

## Identity

- **Feeling**: a carefully engineered professional developer product — an
  instrument, not a dashboard template.
- **Surfaces**: obsidian black, mostly opaque. Glass is a controlled accent,
  never the identity.
- **Accent**: one signal gold used for focus, action and meaning.
- **Atmosphere**: a real snowfall physics engine (see below) — subtle enough
  for long sessions.

## Color tokens

All colors live in `src/styles/globals.css` as CSS custom properties; Tailwind
maps onto the same variables (`text-polar-accent`, `bg-polar-surface1`, …), so
the three themes re-skin the whole application by swapping a root class.

| Token | Polar (default) | Observatory | Daylight |
|:--|:--|:--|:--|
| `--bg-canvas` / `--bg-deep` | `#090909` / `#050505` | `#111113` / `#0c0c0e` | `#f4f2ec` / `#e7e4dc` |
| `--surface-0..3` | `#0e..`–`#252525` | graphite grays | warm paper whites |
| `--accent` / `--accent-strong` | `#F5C542` / `#FFD968` | same gold | `#9e7412` / `#7e5a0c` |
| `--border-active` | `#57451E` | `#57451E` | `#9a741a` |
| `--text-primary` / `-secondary` / `-muted` | `#F5F5F0` / `#A3A3A3` / `#686868` | neutral grays | ink browns |
| semantic | success/pine `#5E9E76`, warning `#E2A54C`, danger `#E2606C` | same | darkened |

Rules:

- Never hardcode a color in a component — use a token (or a Tailwind utility
  that resolves one).
- Text contrast on surfaces must stay readable; gold text is reserved for
  headings/accents on dark, never body copy on gold.
- Semantic colors (success/warning/danger) keep their meaning across themes.

## Geometry & motion

- Panel radius `10px`, control radius `8px` (tight instrument geometry).
- Glass blur is capped (`9px` in the default theme) — translucency is a hint.
- Motion durations: `140ms` fast, `360ms` slow, `cubic-bezier(0.32,0.72,0,1)`.
- Everything animated freezes under `prefers-reduced-motion` **and** the
  user's in-app ambient-motion setting (`[data-motion='reduced']`).

## The signature gradient

One animated gradient drives every accent in the product
(`--grad-signature`): **obsidian → deep amber → signal gold → obsidian**.
It is implemented as a `background-position` sweep (`@keyframes
solaris-sweep`) — GPU compositing only, no layout work — and it freezes under
reduced motion.

Use it selectively (never on charts or reading areas):

| Primitive (`src/design/gradient.tsx`) | Purpose |
|:--|:--|
| `GradientHero` | dashboard hero panels (sweep at 14% on a solid surface) |
| `GradientButton` | the primary action, once per view |
| `GradientText` | a single headline word/mark |
| `AmbientGlow` | soft warm halo anchoring primary content |
| `ProcessingBar` | indeterminate busy state (gold comet) |

## Component contracts

Every 1.x class name still exists (`glass`, `instrument`, `polar-btn-*`,
`polar-badge-*`, `readout`, `rail-item`, …) — the redesign re-cut their token
values, not their contracts. New classes cover the mobile shell
(`mobile-dock`, `mobile-dock-item`, `mobile-sheet`) and the snow planes
(`snow-layer-back` z 0, `snow-layer-front` z 41, both `pointer-events: none`).

## Snow physics (design constraints)

The snow engine (see `src/snow/`) is atmosphere, not decoration:

- intensity varies by route (Studio/Training/Analysis/Settings run low) and by
  the user's Off/Low/Medium/High preference (persisted);
- snow **never** renders above dialogs, inputs or reading surfaces — the front
  plane (z 41) sits above the dock and bottom nav only, below every overlay;
- accumulation lands on registered surfaces only: the command dock, the
  mobile bottom nav and the site footer (`data-snow-surface="accumulate"`;
  `data-snow-warm="true"` marks warm zones that melt faster).

## Typography

Offline-first stack: `Vazirmatn` → system UI fallbacks (no network font
fetch). Persian (RTL) and English render from the same stack; numerals are
tabular in readouts via `.mono`.
