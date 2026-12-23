---
name: "WMO Events — Royal Blue Design System"
description: "Blueish liquid glass morphism design system for WMO Events with frosted translucent surfaces, luminous sky-to-royal ambient backdrop, Plus Jakarta Sans typography, and 10px/8px corners."
---

## Overview

**WMO Events (Royal Blue)** pairs a luminous blueish liquid-glass ambient backdrop (`#EAF2FF` with soft cobalt and sky radial blooms) with translucent frosted glass panels (`backdrop-filter: blur(20px) saturate(180%)`), specular white-blue inner highlights, and grounded Royal/Collegiate Blue (`#1D4ED8`) accents. A fixed 240px frosted left navigation rail pairs with a transparent scrollable content workspace so cards float cleanly over the ambient mesh.

## Colors

Grounded Royal/Collegiate Blue (`#1D4ED8`) anchors primary actions and active navigation states, paired with a translucent `#DBEAFE` tint over an `#EAF2FF` blueish liquid canvas. Purple and indigo tones are strictly excluded.

```yaml
colors:
  primary: "#1D4ED8"
  on-primary: "#FFFFFF"
  primary-hover: "#1E40AF"
  primary-container: "#DBEAFE"
  on-primary-container: "#1D4ED8"
  surface-canvas: "#EAF2FF"
  surface: "#F8FBFF"
  surface-subtle: "#E2EDFF"
  on-surface: "#0F172A"
  on-surface-secondary: "#475569"
  on-surface-muted: "#64748B"
  border-subtle: "#C7DBFA"
  border-sidebar: "#C7DBFA"
  border-footer: "#DCE8FC"
  border-strong: "#93C5FD"
  status-live: "#15803D"
  status-live-bg: "#ECFDF5"
  status-warning: "#B45309"
  status-warning-bg: "#FFFBEB"
  status-danger: "#BE123C"
  status-danger-bg: "#FFF1F2"
```

## Typography

**Plus Jakarta Sans** provides confident, approachable geometric clarity with tight `-0.02em` letter-spacing on headings, readable `14px` body copy, and concise sentence-case metadata. **JetBrains Mono** is reserved for Register Numbers (e.g., `WMAYBCA007`), UTRs, timestamps, and pass IDs.

Icons: Lucide

```yaml
typography:
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.48px
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.36px
  headline-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.32px
  body-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

A fixed `240px` left sidebar (`h-screen`) pairs with a scrollable main content pane (`max-w-5xl mx-auto px-8 py-8`). Event cards sit in a balanced 3-column grid with `24px` (`gap-6`) spacing and `16px` (`p-4`) card body padding.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 28px
  page-margin: 32px
```

## Elevation & Depth

Cards, sidebars, and drawers use translucent blueish liquid glass surfaces (`rgba(255, 255, 255, 0.72)` to `rgba(235, 244, 255, 0.58)`) with `backdrop-filter: blur(20px) saturate(180%)`, crisp specular white-blue borders (`rgba(255, 255, 255, 0.8)`), inner top highlights (`inset 0 1px 0 rgba(255, 255, 255, 0.9)`), and soft royal-blue ambient elevation (`0 8px 28px rgba(29, 78, 216, 0.08)`).

## Shapes

Balanced `10px` corners on cards and images (`rounded-md`), `8px` on buttons and inputs (`rounded`), and full pills (`rounded-full`) for avatars and subtle status dots.

```yaml
rounded:
  sm: 6px
  DEFAULT: 8px
  md: 10px
  lg: 12px
  full: 9999px
```

## Motion & Micro-interaction

Interactive hover and state transitions resolve in `150ms` with `ease-out`. No decorative looping animations.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: ease-out
```

## Voice & Content Strategy

Warm, direct, campus-authentic copy. Use sentence case for headings, card titles, and metadata (`"Sat, Dec 28 · 9:00 AM"`, `"Main Auditorium · μLearn WMO"`, `"72 / 100 going"`, `"Register →"`). Keep actions concise and verb-led.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Searchbar** → `@components/searchbar.html` — `searchbar-standard`, `searchbar-with-suggestions`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`

## Do's and Don'ts

- **Do** use `#1D4ED8` for primary actions, active sidebar items (`#DBEAFE` tint), event date lines, and card footer `"Register →"` links.
- **Do** float frosted glass panels over the luminous blueish liquid gradient canvas so `backdrop-filter` blur and specular highlights read clearly.
- **Do** keep the left sidebar fixed (`240px`) and non-scrolling, with `+ New Event` inside the sidebar and an anchored user footer (`Aafthab Rahman`, `Community Lead · BCA`).
- **Don't** use purple, violet, or indigo hues anywhere.
- **Don't** add opaque flat backgrounds to `<main>` that hide the blueish liquid ambient mesh.
- **Don't** use ALL-CAPS monospace metadata everywhere.
