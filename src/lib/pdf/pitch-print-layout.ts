/** Runs inside Chromium after fonts load. Keep this function self-contained for page.evaluate. */
export async function fitPitchPrintFrames() {
  await document.fonts?.ready;
  const overflow: number[] = [];
  for (const article of document.querySelectorAll<HTMLElement>('article[data-pitch-page]')) {
    const scale = article.getBoundingClientRect().width / 960;
    const page = Number(article.dataset.pitchPage);
    if (!scale || !Number.isInteger(page) || page < 1) throw Error('PITCH_PRINT_PAGINATION');
    // A chart has its own vector coordinate system. Never shrink its labels
    // as text, or let even a single clipped pixel pass the print gate.
    for (const plot of article.querySelectorAll<HTMLElement>('.mark.plot')) {
      if (!plot.clientWidth || !plot.clientHeight || plot.scrollHeight > plot.clientHeight || plot.scrollWidth > plot.clientWidth) {
        overflow.push(page);
        break;
      }
    }
    for (const box of article.querySelectorAll<HTMLElement>('.copy, .mark:has(> table)')) {
      const minimum = 12 * scale;
      let size = parseFloat(getComputedStyle(box).fontSize);
      while (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) {
        if (!(size > minimum)) {
          if (!overflow.includes(page)) overflow.push(page);
          break;
        }
        size = Math.max(minimum, size - scale * .5);
        box.style.fontSize = size + 'px';
      }
    }
  }
  return overflow;
}
