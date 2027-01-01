// index.html asks only for what the sign-in screen shows: Nunito 500 and 700 (job 165a), and Familjen Grotesk 700 for titles.
// No lighter or in-between Nunito, here or there: text with no weight of its own (400) must come out at 500, and bold (600) at 700.
// The rest of the board's typefaces (the Nunito italics, and the Typewriter, Serif and Handwritten text styles)
// come with the board, so someone who only signs in never downloads them.
const FONTS =
  'https://fonts.googleapis.com/css2?family=Nunito:ital,wght@1,500;1,700&family=IBM+Plex+Mono:ital,wght@0,400;0,600;1,400;1,600&family=Lora:ital,wght@0,400;0,600;1,400;1,600&family=Caveat:wght@400;700&display=swap';

if (!document.querySelector(`link[href="${FONTS}"]`)) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONTS;
  document.head.append(link);
}
