## Honey Block, the website's bold look inside the app (2026-12-26)

The owner asked for "bolder redesign options", was shown three (A Honey Block, B, C Ledger) on a sample board in light and dark, and answered "A please". It replaces the Honey Workshop look of 2026-10-16.

**Earlier decisions this pick changes** (each was visible in the picked pictures):

- Titles are in Familjen Grotesk, the website's title font; the app had kept IBM Plex Sans for them. Body text stays IBM Plex Sans.
- The "Honey well" tick boxes (2026-10-23) become clear squares with a dark outline that fill with solid honey. Their size, their place on the line and their spacing are the same.
- The calm 64px cream toolbar becomes a solid honey one, 76px tall (64px in a narrow or low window), the same in dark mode.
- The light pastel container colors (2026-10-15) and the dark fills (2026-12-04) are stronger, with the same names, so saved boards keep their colors. A colored card's header takes its color at full strength, not 60%.
- An uncolored container follows the color theme (a deeper shade of the board) instead of keeping one warm gray in every theme (2026-10-19).
- A finished list's count is in full ink, bold, instead of green.

**Calls made while building:**

- No saved block may get taller, because that would push its neighbors. 117 sample blocks were measured before and after at five settings; none grew.
- Every colored container and colored card header uses its color's own text color for small words and icons, not only the bold ones: the soft grays are too faint on the stronger pastels.
- The container's title has the whole row until the container is pointed at; its three buttons then show over the end of the title. Selected, or while typing, the title keeps clear of them.
- Share shows its word from 1401px wide; below that only its picture, so every button still fits a 1280px window.
- The old Small and Large on a title stay shares of the usual size, so they grow with it. A size saved as a number stays exactly that many px: a container title set to 16 or 18 before now is a little smaller than an untouched one (20). Saved boards are not rewritten for a look; picking 20 in the size box makes it usual again.
- Habits keeps its green, and the Visualizer keeps its own look.
- A downloaded picture is measured in whole pixels, so its size is the same at every zoom (one row of pixels could be cut off before).
