# LiveSnaps responsive layout standard

**Status:** required for all UI work from 2026-12-10, set by the owner.
**Applies to:** every screen, window and component, new or changed. The app must adjust to phones, tablets and laptops through responsive layouts, flexible containers and adaptive sizing rules, never fixed pixel dimensions.

## 1. Mobile-first
- Design and build the phone layout first, with the essential content and actions only.
- Add larger layouts on top with breakpoint prefixes:
  - unprefixed Tailwind classes = phone
  - `sm:` / `md:` / `lg:` / `xl:` = larger screens
- Never build for a large screen first and then shrink it.

## 2. Size classes and breakpoints

| Size class | Width | Typical devices | Navigation | Columns |
| --- | --- | --- | --- | --- |
| Compact | < 640 px | phones | bottom bar, 5 items max | 1 |
| Medium | 640–1023 px | tablets upright, small laptops | bottom bar (upright) | 2 |
| Expanded | ≥ 1024 px | tablets sideways, laptops, desktops | side rail | 2–3 |
| Wide | ≥ 1280 px | large laptops, desktops | side rail | 3, content capped at a max width |

- Use Tailwind's breakpoints (`sm` 640, `md` 768, `lg` 1024, `xl` 1280).
- Change column counts, navigation style and spacing at these thresholds.
- Use **container queries** (`@container`) for components that appear in slots of different sizes, such as the field, stat cards and the score bar. Those components must adapt to their container, not to the window.

## 3. Flexible containers (no fixed sizes)
- **Layout primitives:**
  - Lay out with Flexbox or CSS Grid plus `gap`.
  - Set widths with `%`, `fr`, `minmax()`, `flex-1`, and `max-w-*` caps.
- **Banned on containers:**
  - fixed pixel `width`/`height` (`w-[600px]`, `h-[480px]`, inline `style={{ width: 600 }}`)
  - full-screen `h-screen` / `100vh`
- **Full-screen areas:** use `dvh` units (`min-h-dvh`) so phone browser bars don't cut content.
- **Heights:** come from content. Where a shape must hold, use `aspect-ratio` (the field, player photos, logos).
- **One frame:** the header, content and navigation share the same frame and the same edges. No part of the app may be wider than the frame.
- **Allowed fixed px:** borders and hairlines, icon sizes, small radii, and minimum touch sizes.

## 4. Fluid typography and media
- **Text sizes:**
  - Use `rem` units (Tailwind text sizes) so text follows the device's text-size and zoom settings.
  - Headings may scale with `clamp()`.
  - Minimum readable text is `0.75rem` (12 px).
- **Form fields:** at least `1rem` (16 px) on phones; smaller makes iPhones zoom in on focus.
- **Long text:** it wraps, or is truncated with the full text available (title/tooltip or a details view). Text never overlaps other text.
- **Media:** images, SVGs and video use `max-width: 100%` with `object-fit`, so they never overflow or get clipped.
- **The field:** drawn to scale inside its container. Player spots are sized from the container so they can't overlap.

## 5. Touch and device details
- **Touch targets:** every tap target is at least 44 × 44 px, with at least 8 px between targets.
- **Safe areas:** respect `env(safe-area-inset-*)` (iPhone notch and home bar) on fixed top and bottom bars.
- **Orientation:** support both, especially tablets turned sideways on the sideline.
- **Windows (dialogs):** full-screen sheets on Compact. Centered, readable-size dialogs on Medium and up.
- **Hover:** never the only way to reach an action. Touch devices have no hover.

## 6. Testing (required for every UI change)
- **Viewport matrix:** check every changed screen with the demo season loaded at these sizes:

  | Viewport | Represents |
  | --- | --- |
  | 360 × 740 | small Android phone |
  | 390 × 844 | iPhone |
  | 820 × 1180 | iPad upright |
  | 1180 × 820 | iPad sideways |
  | 1440 × 900 | laptop |
  | 1906 × 900 | owner's laptop |
  | 1920 × 1080 | desktop |

- **Text zoom:** also check once at 200% browser text zoom.
- **Fails:**
  - horizontal scrolling of the page (tables may scroll inside their own box)
  - overlapping or clipped text
  - content hidden under fixed bars
  - a tap target under 44 px
  - an empty layout that wastes most of a large screen
- **Before/after screenshots:** taken with the screenshot harness and reviewed before merging.
- **Real devices:** the owner also spot-checks on a real phone and iPad before a release.

## 7. Definition of done for UI work
1. Built mobile-first with flexible containers; no banned fixed sizes.
2. Passes the viewport matrix and the 200% text check.
3. Reviewed with screenshots at every size by someone other than the builder.
4. All tests, the type-check and the build pass.
