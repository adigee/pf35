// DialKit live controls for the 404 page (404.html). Dev-only: injected by
// dev/vite.config.js, never referenced by the shipped page.
//
// Defaults are the page's current production values:
//   copyWidth    62ch    --application-copy-width (.nf-content max-width)
//   shellPadding 2rem    --sp-8 (.nf-shell padding)
//   labelGap     1.25rem --sp-5 (eyebrow → headline)
//   titleGap     1.5rem  --sp-6 (headline → body copy)
// "Save changes" in the panel rewrites the defaults below. To ship a tuned
// value, copy it into the <style> block in 404.html (prefer the matching
// --sp-* token when one exists).
import { createDialKit, createDialRoot } from 'dialkit/vanilla'
import 'dialkit/vanilla/styles.css'

const shell = document.querySelector('.nf-shell')
const content = document.querySelector('.nf-content')
const label = content.querySelector('.b-label')
const title = content.querySelector('.b-title--xl')

createDialRoot({ position: 'bottom-right' })

const dial = createDialKit('404 page', {
  layout: {
    copyWidth: [62, 30, 90, 1],
    shellPadding: [2, 0, 6, 0.25],
  },
  spacing: {
    labelGap: [1.25, 0, 4, 0.125],
    titleGap: [1.5, 0, 4, 0.125],
  },
  replayHighlight: { type: 'action' },
}, {
  id: '404-page',
  onAction(path) {
    // The highlighter component replays its sweep on click.
    if (path === 'replayHighlight') title.querySelector('[data-highlight]')?.click()
  },
})

dial.subscribe((v) => {
  content.style.maxWidth = v.layout.copyWidth + 'ch'
  shell.style.padding = v.layout.shellPadding + 'rem'
  label.style.marginBottom = v.spacing.labelGap + 'rem'
  title.style.marginBottom = v.spacing.titleGap + 'rem'
})
