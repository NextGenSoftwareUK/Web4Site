'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// Firefox cannot capture an image taller than 32767 pixels, so a longer page is captured down to that height.
async function withinCaptureLimit(page) {
  const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth,
    height: document.documentElement.scrollHeight, ratio: window.devicePixelRatio || 1 }));
  const limit = Math.floor(32000 / size.ratio);
  return size.height > limit ? { clip: { x: 0, y: 0, width: size.width, height: limit } } : {};
}

async function captureAndAudit(page, screen, directory, failures) {
  const { expect } = require("@playwright/test");
  const options = { fullPage: true, animations: 'disabled', caret: 'hide',
    mask: [page.locator('#sandbox-demo-avatar-label'), page.locator('#hyperdrive-refresh-time')],
    maskColor: '#6f84a8', ...await withinCaptureLimit(page) };
  await page.screenshot({ ...options, path: path.join(directory, screen + '.png') });
  try {
    await expect(page).toHaveScreenshot(screen + '.png', options);
  } catch (error) {
    failures.push(screen + ': ' + error.message);
  }

  const runtime = process.env.PLAYWRIGHT_RUNTIME || process.env.OASIS_PROFILE_BROWSER_RUNTIME;
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js', { paths: [runtime] }) });
  failures.push(...(await audit(page)).map(issue => screen + ': ' + issue));
  const disclosures = page.locator('#panel-' + screen + ' details:not([open])');
  const opened = await disclosures.elementHandles();
  try {
    for (const disclosure of opened) await disclosure.evaluate(element => { element.open = true; });
    if (opened.length)
      failures.push(...(await audit(page)).map(issue => screen + ': expanded disclosures: ' + issue));
  } finally {
    for (const disclosure of opened) {
      await disclosure.evaluate(element => { element.open = false; });
      await disclosure.dispose();
    }
  }
  const screenFailures = failures.filter(issue => issue.startsWith(screen + ':'));
  if (screenFailures.length)
    await fs.appendFile(path.join(directory, 'visual-findings.txt'), screenFailures.join('\n') + '\n');
}

function audit(page) {
  return page.evaluate(async (phone) => {
    const issues = [];
    const root = document.documentElement;
    if (Math.max(root.scrollWidth, document.body.scrollWidth) > root.clientWidth + 1)
      issues.push('Horizontal page overflow');
    if (root.scrollHeight * (window.devicePixelRatio || 1) > 32000)
      issues.push('Page taller than 32000 device pixels: page, collapse or scroll the long content');

    const label = el => el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.classList[0] ? '.' + el.classList[0] : '');
    const visible = el => {
      for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
        if (ancestor.matches('details:not([open])') && !ancestor.querySelector(':scope > summary')?.contains(el))
          return false;
      }
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility === 'visible';
    };
    // A sticky or fixed header passes over whatever has scrolled beneath it: that is not a layout fault.
    const pinned = el => {
      for (let node = el; node && node !== document.body; node = node.parentElement)
        if (['sticky', 'fixed'].includes(getComputedStyle(node).position)) return node;
      return null;
    };
    // The part of a box a reader can see: what a scrolling panel has scrolled away takes no space on screen.
    const shown = (el, rect) => {
      let { left, top, right, bottom } = rect;
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const box = node.getBoundingClientRect();
        left = Math.max(left, box.left); right = Math.min(right, box.right);
        top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom);
      }
      return right > left && bottom > top ? { left, top, right, bottom } : null;
    };
    const controls = [...document.querySelectorAll('button, input:not([type=hidden]), textarea, select, a[href], summary, [role=button], [role=tab]')].filter(visible);
    const boxes = controls.map(el => ({ el, box: el.getBoundingClientRect() }));
    for (const { el, box } of boxes) {
      if (box.width < 44 || box.height < 44) issues.push(label(el) + ': touch target below 44 px');
      if (box.left < -1 || box.right > root.clientWidth + 1) issues.push(label(el) + ': control is cut off horizontally');
    }
    for (let i = 0; i < boxes.length; i++) {
      const { el, box } = boxes[i];
      for (const next of boxes.slice(i + 1)) {
        if (el.contains(next.el) || next.el.contains(el) || pinned(el) !== pinned(next.el)) continue;
        const a = shown(el, box);
        const b = shown(next.el, next.box);
        if (!a || !b) continue;
        const x = Math.max(0, a.left - b.right, b.left - a.right);
        const y = Math.max(0, a.top - b.bottom, b.top - a.bottom);
        if (Math.hypot(x, y) < 7.99) issues.push(label(el) + ' and ' + label(next.el) + ': control spacing below 8 px');
      }
    }
    for (const el of [...document.querySelectorAll('button, input:not([type=hidden]), textarea, select, .card')].filter(visible)) {
      const style = getComputedStyle(el);
      if (['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].some(key => parseFloat(style[key]) < 12))
        issues.push(label(el) + ': padding below 12 px');
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const textBoxes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !el || el.closest('script, style, noscript') || !visible(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0);
      if (!rects.length) continue;
      const style = getComputedStyle(el);
      const font = parseFloat(style.fontSize);
      const line = parseFloat(style.lineHeight);
      if (!Number.isFinite(line) || line / font < 1.399) issues.push(label(el) + ': text line height below 1.4 or unspecified');
      if (phone && font < 16 && !el.closest('button, input, label, h1, h2, h3, h4, h5, h6, [role=tab]'))
        issues.push(label(el) + ': phone body text below 16 px');
      for (const rect of rects) {
        for (let clip = el; clip && clip !== document.body; clip = clip.parentElement) {
          const clipStyle = getComputedStyle(clip);
          const b = clip.getBoundingClientRect();
          if ((['hidden', 'clip'].includes(clipStyle.overflowX) && (rect.left < b.left - 1 || rect.right > b.right + 1)) ||
              (['hidden', 'clip'].includes(clipStyle.overflowY) && (rect.top < b.top - 1 || rect.bottom > b.bottom + 1))) {
            issues.push(label(el) + ': text clipped by ' + label(clip));
            break;
          }
        }
        const seen = shown(el, rect);
        if (seen) textBoxes.push({ el, rect: seen });
      }
    }
    textBoxes.sort((a, b) => a.rect.top - b.rect.top);
    for (let i = 0; i < textBoxes.length; i++) {
      const { el, rect } = textBoxes[i];
      for (let j = i + 1; j < textBoxes.length && textBoxes[j].rect.top < rect.bottom - 1; j++) {
        const other = textBoxes[j];
        if (el === other.el || el.contains(other.el) || other.el.contains(el) || pinned(el) !== pinned(other.el)) continue;
        const b = other.rect;
        if (Math.min(rect.right, b.right) - Math.max(rect.left, b.left) > 1 &&
            Math.min(rect.bottom, b.bottom) - Math.max(rect.top, b.top) > 1)
          issues.push(label(el) + ' and ' + label(other.el) + ': overlapping text');
      }
    }
    const axe = await globalThis.axe.run();
    for (const rule of axe.violations)
      issues.push('axe ' + rule.id + ': ' + rule.nodes.map(node => node.target.join(' ')).join(', '));
    return [...new Set(issues)];
  }, (process.env.UI_SIZE || process.env.OASIS_SANDBOX_UI_SIZE) === 'pixel7');
}

async function auditResult(page, state, directory, failures) {
  const findings = (await audit(page)).map(issue => state + ': ' + issue);
  if (!findings.length) return;
  failures.push(...findings);
  await fs.appendFile(path.join(directory, 'visual-findings.txt'), findings.join('\n') + '\n');
  await page.screenshot({ fullPage: true, animations: 'disabled', ...await withinCaptureLimit(page),
    mask: [page.locator('#sandbox-demo-avatar-label'), page.locator('#hyperdrive-refresh-time')],
    maskColor: '#6f84a8', path: path.join(directory, state + '-failure.png') });
}

module.exports = { captureAndAudit, auditResult };
