# MergeFlow design system

This document records the nine static screen designs in `design/` and the supplied hero reference. The screen files are desktop compositions designed around a 1440px canvas. The rules below are the design constraints for future implementation.

## Screen inventory

1. **Hero** — Brand navigation, product headline and calls to action, a ranked pull request preview, and five maintainer trust points.
2. **The Pile** — Explains why pull requests should be ordered by importance and shows an unranked stream of pull request pills.
3. **How it works** — Shows the four ranking stages beside a dependency graph highlighting the changed file and its dependents.
4. **The Queue** — Shows filters, a ranked maintainer queue with a short reason per pull request, and an inspector with signals and actions.
5. **Rules** — Shows ranking presets and weight sliders beside a compact queue preview that can be replayed against closed pull requests.
6. **Contributors** — Shows the contributor-facing check and bot comment, explaining that contributors do not see rank and need no account.
7. **What stays yours** — States that maintainers keep control of closes, merges, and source code, followed by items outside the first version.
8. **Questions** — Shows a six-item FAQ accordion, with the shadow-mode answer open.
9. **Close and Footer** — Ends with the install/demo calls to action, navigation, and a statement that MergeFlow never closes or merges pull requests.

## Color tokens

| Token | Value | Use |
| --- | --- | --- |
| Navy | `#14213D` | Primary ink and dark section surface |
| Deep navy | `#0B1326` | Hero and footer background |
| Navy lift | `#1B2B4D` | Raised contrast for dark queue surfaces |
| Cream | `#F4EDE0` | Light surface and text on dark surfaces |
| Cream deep | `#E7DCC8` | Soft inset surface and queue rows |
| Coral | `#FF6B5B` | Maintainer-attention accent |
| Coral soft | `#FF9C8F` | Soft coral token added per request |

Cream and navy provide the main light/dark pairing. The screens use low-opacity versions of these colors for secondary text, borders, and dividers. Coral is reserved by meaning in the rules below.

## Typography tokens

**Display and interface:** Hanken Grotesk, with weights 300, 400, 500, and 600. Display headings are light (300), body copy is regular (400), and selected actions or emphasis use medium (500).

**Technical details:** IBM Plex Mono, usually 400 or 500, for pull request numbers, weights, file paths, and short technical labels.

| Size | Typical role in the screens |
| --- | --- |
| 88px | Hero display headline |
| 80px | Closing headline |
| 60px | Section headlines |
| 36px | Process stages |
| 34px | Ownership ledger statements |
| 28px | FAQ expand/collapse marks |
| 24px | FAQ questions and inspector heading |
| 22px | Impact-card title |
| 20px | Lead copy and queue item titles |
| 19px | Pull request pills in the pile section |
| 18px | Supporting copy and technical identifiers |
| 17px | Wordmark and queue-card heading |
| 16px | Body copy and primary buttons |
| 15px | Navigation and standard row labels |
| 14px | Controls, metadata, and compact body copy |
| 13px | Supporting text and technical metadata |
| 12px | Badges and compact identifiers |
| 11px | Small signal/status labels |

Display headings use tight tracking, usually `-0.035em` with line height around `0.98–1.15`. Body copy generally uses `1.4–1.6` line height. Use opacity for secondary text instead of adding new gray tokens.

## Spacing tokens

The screens use a flexible, mostly 4px-based spacing vocabulary, with small optical adjustments in chips and controls. Common authored values are:

`2, 3, 4, 6, 8, 9, 10, 12, 13, 14, 16, 18, 20, 24, 26, 28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 88, 96, 100, 104, 120, 130, 140px`.

Use 2–16px for compact metadata, chip padding, and control gaps; 18–48px for cards and component spacing; and 56–140px for section rhythm and page gutters. Main compositions use 64–120px horizontal gutters and 80–140px vertical section padding. Keep related queue metadata close and separate major content columns with generous gaps (48–80px).

## Radii and surfaces

- Cards use a 20px radius and a flat surface.
- Pill buttons, filters, and status chips use a fully rounded radius (`9999px`).
- Circular markers and avatars use a 50% radius.
- The source comps also show 12–16px radii on dense nested rows and comment insets; keep these subordinate to the 20px card rule.
- Use thin, low-contrast borders and dividers to group content. Avoid adding shadows to flat cards.
- The hero reference uses a dark field, a restrained coral glow, and a translucent queue preview. Keep glass treatment exclusive to that hero queue card.

## Component rules

- **Queue row:** Show rank, pull request title and number, concise status, and one short reason. Mark the top item with a coral edge/accent; keep other statuses neutral or outlined.
- **Queue inspector:** Pair the selected item with a readable list of ranking signals, each with a result, weight, and short explanation, followed by maintainer actions.
- **Filter and preset controls:** Use compact pills; make the selected option legible through a clear surface/ink change.
- **Rule weights:** Keep labels and values aligned above simple rounded tracks. Show the queue preview beside the controls.
- **Impact graph:** Highlight the changed file, connect it to dependent files, and keep secondary nodes and links visually quiet.
- **Contributor view:** Show a single check and a concise bot comment; do not expose the maintainer ranking.
- **FAQ:** Use full-width separators, clear question labels, and simple plus/minus open-state marks.
- **Calls to action:** Use pill-shaped controls with clear primary and secondary treatments. Labels on coral use navy ink.
- **Hero reference:** Place the product headline and primary action to the left, with the queue preview to the right over the dark hero field.

## Required rules

coral means only that something needs the maintainer; every label on coral is navy; coral is never text or a focus ring on cream; glass appears only on the hero queue card; cards are flat with a 20px radius.
